import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access, readFile, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { buildRequestIndex, requestFlow, scanWorkspace } from "../dist/index.js";
import { combined } from "./fixtures/combined.mjs";

const cli = resolve("dist/cli/index.js");
const gateway = "gateway::route:GET:/pages";
const read = path => readFile(path, "utf8");
const call = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

test("workspace CLI, report, explorer and MCP follow binding and RPC declaration across distinct roots", async () => {
  const { workspace, dir } = await combined();
  const args = ["--workspace", workspace, "--output", "view"];
  const res = call("scan", ...args);
  assert.equal(res.status, 0, res.stderr);
  const output = resolve(dir, "view");
  const graph = JSON.parse(await read(resolve(output, "graph.json")));
  const workspaceInfo = graph.workspace;
  assert.equal(workspaceInfo.projects.length, 6);
  assert.ok(workspaceInfo.projects.every(p => p.revision?.length === 64));
  assert.equal(workspaceInfo.links.length, 3);
  assert.deepEqual(workspaceInfo.links.filter(l => l.protocol === "http").map(l => [l.source, l.destination, l.operation]),
    [["cms","gateway","GET /pages/refresh"],["gateway","cms","GET /pages"]]);
  assert.ok(workspaceInfo.links.every(l => l.status === "linked" && l.destination !== "archive"));
  const index = buildRequestIndex(graph);
  const data = await read(resolve(output, "viewer/flow-data.js"));
  assert.ok(!data.includes(dir));
  assert.deepEqual(JSON.parse(data.slice("window.__ATLAS_FLOW__=".length, -2)), JSON.parse(JSON.stringify(index)));
  const flow = requestFlow(index, gateway);
  const rpc = flow.steps.at(-1);
  assert.equal(rpc.target, "catalog::method:PageController.list");
  assert.equal(rpc.remote.operation, "shop.v1.Catalog.List");
  assert.deepEqual([rpc.remote.site, rpc.remote.contract, rpc.remote.server].map(s => [s.file, s.startLine]),
    [["gateway/src/main.ts", 7], ["contract/catalog.proto", 3], ["catalog/src/main.ts", 6]]);
  assert.equal(rpc.remote.contract.installed, "1.0.0");
  assert.equal(rpc.remote.contract.version, "1.0.0");
  assert.equal(index.routes.filter(r => r.label === "GET /pages").length, 4);
  assert.equal(call("report", ...args).status, 0);
  assert.match(await read(resolve(output, "report.md")), /shop\.v1\.Catalog\.List/);
  assert.match(call("scan", "--path", dir, ...args).stderr, /--path.*--workspace/);
  for (const member of workspaceInfo.projects) await assert.rejects(access(resolve(dir, member.id, ".atlas")));
  const client = new Client({ name: "atlas-workspace", version: "1" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [cli, "mcp", ...args], stderr: "pipe" }));
  try {
    const find = async query => (await client.callTool({ name: "atlas_find_flow", arguments: {query} })).structuredContent;
    assert.equal((await find("GET /pages")).candidates.length, 4);
    assert.deepEqual((await find(gateway)).request, JSON.parse(JSON.stringify(flow)));
    const impact = (await client.callTool({ name: "atlas_get_impact", arguments: { id: rpc.target, project: "gateway" } })).structuredContent;
    assert.ok(impact.paths.some(p => p.source.id === gateway));
    assert.ok(impact.paths.every(p => p.source.project === "gateway"));
    assert.deepEqual(JSON.parse(call("impact", ...args, "--id", rpc.target, "--project", "gateway").stdout), impact);
    assert.match(call("impact", ...args, "--id", rpc.target, "--format", "markdown").stdout, /gateway::route:GET/);
  } finally { await client.close(); }
});

test("contract version change, missing method, optional removal and required failure never retarget a call", async () => {
  const { dir, workspace, manifest } = await combined();
  const run = () => scanWorkspace({ workspace });
  const first = await run();
  const rpc = result => result.graph.workspace.links.find(l => l.protocol === "grpc");
  const cached = await run();
  assert.ok(cached.metadata.cacheHit);
  assert.equal(cached.graph.workspace.revision, first.graph.workspace.revision);
  const pkg = resolve(dir, "contract/package.json");
  const original = await read(pkg);
  await writeFile(pkg, original.replace("1.0.0","2.0.0"));
  const conflict = await run();
  assert.equal(rpc(conflict).status, "unresolved");
  assert.equal(rpc(conflict).reason, "version_mismatch");
  assert.ok(!rpc(conflict).handler);
  await writeFile(pkg, original);
  const proto = resolve(dir, "contract/catalog.proto");
  const schema = await read(proto);
  await writeFile(proto, schema.replace("List(", "Other("));
  assert.equal(rpc(await run()).reason, "missing_contract");
  await writeFile(proto, schema);
  await rename(resolve(dir, "catalog"), resolve(dir, "unlisted"));
  const partial = await run();
  assert.equal(rpc(partial).reason, "missing_project");
  assert.equal(requestFlow(buildRequestIndex(partial.graph), gateway).status, "partial");
  assert.ok(!partial.graph.nodes.some(n => n.id.startsWith("catalog::")));
  assert.ok(!partial.graph.edges.some(e => e.to.startsWith("catalog::")));
  const output = resolve(partial.outputPath, "graph.json");
  const snapshot = await read(output);
  manifest.projects.find(p => p.id === "catalog").optional = false;
  await writeFile(workspace, JSON.stringify(manifest));
  await assert.rejects(run(), /required-missing/);
  assert.equal(await read(output), snapshot);
});

test("unbound names and environments never create cross-service calls", async () => {
  const { workspace, manifest } = await combined();
  await writeFile(workspace, JSON.stringify({ ...manifest, environment: "stage",
    bindings: manifest.bindings.map(b => ({ ...b, environment: "local" })) }));
  const { graph } = await scanWorkspace({ workspace });
  assert.ok(graph.workspace.links.every(l => l.reason === "missing_binding"));
  assert.ok(!graph.edges.some(e => e.type === "calls" && e.metadata?.workspaceLink));
});

test("a gRPC field initialized in another method needs a unique assignment and a resolved constant", async () => {
  const {dir,workspace} = await combined();
  const source = resolve(dir,"gateway/src/main.ts");
  const service = resolve(dir,"catalog/src/main.ts");
  await writeFile(service,"const SERVICE = 'Catalog';\n" + (await read(service)).replace('GrpcMethod("Catalog"', 'GrpcMethod(SERVICE'));
  const template = (await read(source)).replace(/const rpc = [^;]*;\s*return rpc.list/, "return this.remote.list")
    .replace("@Get() list()", "onModuleInit(){this.remote = this.client.getService<Catalog>(SERVICE);}\n  @Get() list()");
  const run = async text => {
    await writeFile(source,text);
    const {graph} = await scanWorkspace({workspace});
    return graph.workspace.links.find(l=>l.protocol==="grpc");
  };
  const linked = await run("const SERVICE = 'Catalog';\n" + template);
  assert.equal(linked.handler,"catalog::method:PageController.list");
  const unknown = await run("import { SERVICE } from 'generated';\n" + template);
  assert.equal(unknown.reason,"unknown_service");
  assert.equal(unknown.handler,undefined);
  const reassigned = await run(template.replace("@Get() list()", "change() {this.remote = this.other;}\n  @Get() list()"));
  assert.equal(reassigned,undefined);
});

test("R31 · gateway rewrite applies once on a segment boundary, within one environment and application",async()=>{
  const {dir,workspace,manifest}=await combined();
  const file=resolve(dir,"gateway/src/main.ts");
  const source=await read(file);
  await writeFile(file,source.replace("cms.invalid/pages","cms.invalid/public/pages"));
  const run=async()=>{
    await writeFile(workspace,JSON.stringify(manifest));
    const {graph}=await scanWorkspace({workspace});
    const all=graph.workspace.links;
    const callback=all.find(l=>l.source==="cms");
    assert.equal(callback.handler,"gateway::method:PageController.refresh");
    assert.equal(callback.rewrite,undefined);
    return all.find(l=>l.source==="gateway" && l.protocol==="http");
  };
  const binding=manifest.bindings.find(b=>b.client==="cms.invalid");
  assert.equal((await run()).status,"unresolved");
  binding.rewrite={from:"/public",to:"/"};
  const linked=await run();
  assert.equal(linked.operation,"GET /public/pages");
  assert.equal(linked.handler,"cms::method:PageController.content");
  assert.deepEqual(linked.rewrite,{from:"/public",to:"/",path:"/pages"});
  await writeFile(file,source.replace("cms.invalid/pages","cms.invalid/publicity/pages"));
  const mismatch=await run();
  assert.equal(mismatch.reason,"prefix_mismatch");
  assert.equal(mismatch.handler,undefined);
  await writeFile(file,source.replace("cms.invalid/pages","cms.invalid/public/pages"));
  binding.environment="other";
  assert.equal((await run()).reason,"missing_binding");
  delete binding.environment;
  binding.rewrite={from:"/public",to:"/private"};
  assert.equal((await run()).reason,"missing_handler");
  for (const bad of ["http://cms.invalid","/../private","//bad","/x?token=y","/public/"]) {
    binding.rewrite.from=bad;
    await assert.rejects(run,/Invalid workspace/);
  }
  delete binding.rewrite;
  manifest.bindings[0].rewrite={from:"/public",to:"/"};
  await assert.rejects(run,/Invalid workspace/);
});
