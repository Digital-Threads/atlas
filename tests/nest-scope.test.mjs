import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { duplicateRoutes } from "./fixtures/duplicate-routes.mjs";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { buildRequestIndex, requestFlow, scanProject } from "../dist/index.js";
import { smallCases } from "./fixtures/analyzer-cases.mjs";

async function scan(files) {
  const projectPath = await mkdtemp(resolve(tmpdir(), "atlas-scopes-"));
  const pkg = JSON.stringify({ name: "scopes", dependencies: { "@nestjs/core": "11", "@nestjs/common": "11" } });
  for (const [file, text] of Object.entries({ "package.json": pkg, ...files })) {
    const path = resolve(projectPath, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  return scanProject({ projectPath });
}

test("R08 keeps each prefix at its bootstrap and excludes test declarations from production", async () => {
  const { graph, risks } = await scan(smallCases.apps);
  const index = buildRequestIndex(graph);
  assert.deepEqual(index.routes.map(r => r.label), ["GET /admin/orders", "GET /store/orders"]);
  for (const route of index.routes) {
    const scope = route.label.split("/")[1];
    assert.equal(route.handlers.length, 1);
    assert.equal(route.handlers[0].site.file, "apps/" + scope + "/main.ts");
    assert.equal(route.app.name, scope);
  }
  assert.ok(graph.nodes.some(n => n.id === "test:apps/store/main.spec.ts"));
  assert.ok(!graph.nodes.some(n => n.label === "TestController"));
  assert.ok(!risks.some(r => r.file?.endsWith(".spec.ts")));
});

test("same URL, shared module, independent useClass tokens and matching method bodies across apps", async () => {
  const files = duplicateRoutes();
  const { graph } = await scan(files);
  const index = buildRequestIndex(graph);
  assert.equal(index.routes.length, 4);
  assert.equal(new Set(index.routes.map(r => r.id)).size, 4);
  const shared = index.routes.filter(r => r.label === "GET /v1/common");
  assert.deepEqual(shared.map(r => r.app.name).sort(), ["admin", "store"]);
  assert.equal(new Set(shared.map(r => r.handlers[0].target)).size, 1);
  for (const r of index.routes.filter(r => r.label === "GET /v1/orders")) {
    const { steps } = requestFlow(index, r.id);
    assert.equal(r.handlers.length, 1);
    assert.equal(steps.at(-1).label, r.app.name + ".invalid");
    assert.ok(steps.every(s => s.evidence[0].file.startsWith("apps/" + r.app.name + "/")));
    const controller = graph.edges.find(e => e.type === "has_method" && e.to === r.handlers[0].target).from;
    const targets = graph.edges.filter(e => e.type === "injects" && e.from === controller && e.metadata?.via === "provider_token");
    assert.equal(targets.length, 1);
    assert.ok(targets[0].to.includes("/" + r.app.name + "/"));
  }
  const tokens = graph.nodes.filter(n => n.metadata?.customProvider && n.label === "ORDERS");
  assert.equal(tokens.length, 2);
  for (const token of tokens) assert.equal(graph.edges.filter(e => e.type === "references" && e.from === token.id).length, 1);
});

test("one source can start two instances of the same module without an identity collision", async () => {
  const { graph } = await scan({ "src/main.ts": `
    @Controller("orders") class OrdersController { @Get() list() {} }
    @Module({controllers: [OrdersController]}) class RootModule {}
    const first = async () => { const app = await NestFactory.create(RootModule); app.setGlobalPrefix("first"); };
    const second = async () => { const app = await NestFactory.create(RootModule); app.setGlobalPrefix("second"); };
  ` });
  const { routes } = buildRequestIndex(graph);
  assert.deepEqual(routes.map(r => r.label), ["GET /first/orders", "GET /second/orders"]);
  assert.notEqual(routes[0].app.id, routes[1].app.id);
  assert.notEqual(routes[0].app.name, routes[1].app.name);
});

test("unregistered controllers remain searchable without claiming a complete path in a known app", async () => {
  const { graph } = await scan({ ...duplicateRoutes(),
    "orphan.ts": '@Controller("orphan") class OrphanController { @Get() list() {} }' });
  const index = buildRequestIndex(graph);
  const route = index.routes.find(r => r.label === "GET /orphan");
  assert.equal(route.app, undefined);
  const flow = requestFlow(index, route.id);
  assert.equal(flow.status, "partial");
  assert.ok(flow.warnings.includes("unknown_application"));
});

test("a single binding in another application cannot supply a missing local token", async () => {
  const files = duplicateRoutes();
  const admin = "apps/admin/src/app.module.ts";
  files[admin] = files[admin].replace('provide: "ORDERS"', 'provide: "OTHER"').replace("orders: OrdersPort", "orders: any");
  const { graph } = await scan(files);
  const index = buildRequestIndex(graph);
  const route = index.routes.find(r => r.app.name === "admin" && r.label.endsWith("orders"));
  assert.ok(!requestFlow(index, route.id).steps.some(s => s.kind === "external"));
  const controller = graph.edges.find(e => e.type === "has_method" && e.to === route.handlers[0].target).from;
  const injections = graph.edges.filter(e => e.type === "injects" && e.from === controller);
  assert.equal(injections.length, 1);
  assert.ok(!graph.edges.some(e => e.from === injections[0].to && e.type === "references"));
});

test("MCP requires disambiguation for identical HTTP labels and accepts the returned appId", async () => {
  const { outputPath } = await scan(duplicateRoutes());
  const client = new Client({ name: "atlas-scope-test", version: "1.0.0" });
  const transport = new StdioClientTransport({ command: process.execPath,
    args: [resolve("dist/cli/index.js"), "mcp", "--path", dirname(outputPath)], stderr: "pipe" });
  await client.connect(transport);
  try {
    const find = async args => (await client.callTool({ name: "atlas_find_flow", arguments: args })).structuredContent;
    const query = "GET /v1/orders";
    const ambiguous = await find({ query });
    assert.equal(ambiguous.request.status, "ambiguous");
    assert.equal(ambiguous.flow.nodes.length, 0);
    assert.equal(ambiguous.candidates.length, 2);
    for (const { appId, application, id } of ambiguous.candidates) {
      const { request, route } = await find({ query, appId });
      assert.equal(route.id, id);
      assert.equal(request.steps.at(-1).label, application + ".invalid");
      assert.deepEqual((await find({ query: id })).request, request);
    }
    assert.equal((await find({ query, appId: "wrong" })).request.status, "not_found");
  } finally {
    await client.close();
  }
});

test("bootstrap factories keep imports local and follow the prefix of the actual instance", async()=>{
  const {graph}=await scan({
    "src/prefix.ts":'export const ROOT="shop" as const;',
    "src/setup.ts":'import {ROOT as PREFIX} from "./prefix.js"; export function setup(app:any){app.setGlobalPrefix(PREFIX)}',
    "src/app.ts":'@Controller("orders") class Orders { @Get() list() {} } @Module({controllers:[Orders]}) class OrdersModule {} @Module({}) export class App { static site(){return {module:App,imports:[OrdersModule]}} static worker(){return {module:App,imports:[]}} }',
    "src/apps/main.ts":'import {App} from "../app.js"; import {setup} from "../setup.js"; async function start(){const app=await NestFactory.create(App.site());setup(app)}',
    "src/apps/worker.ts":'import {App} from "../app.js";async function boot(){const app=await NestFactory.create(App.worker());app.setGlobalPrefix("worker")}',
  });
  assert.deepEqual(buildRequestIndex(graph).routes.map(r=>[r.label,r.app?.name]),[["GET /shop/orders","main"]]);
});
test("conditional or excluded global prefixes never establish a single confirmed path", async()=>{
  for(const setup of ['if (enabled) setup(app)','app.setGlobalPrefix("site",{exclude:["orders"]})','app.setGlobalPrefix(env.PREFIX)']){
    const {graph}=await scan({"main.ts":'@Controller("orders") class Orders {@Get() list(){}} @Module({controllers:[Orders]}) class Root {} function setup(app){app.setGlobalPrefix("site")} async function boot(){const app=await NestFactory.create(Root);'+setup+'}'});
    assert.equal(buildRequestIndex(graph).routes[0].app.prefixUnknown,true);
  }
});
