import { readCatalog, readFlow } from "./fixtures/offline.mjs";
// Compare against the target behavior without making the current defects a CI requirement.
import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { GraphBuilder, GraphQuery, buildRequestIndex, mergeRuntimeEvidence, requestFlow, scanProject } from "../dist/index.js";
import { smallCases } from "./fixtures/analyzer-cases.mjs";

const dir = await mkdtemp(resolve(tmpdir(), "atlas-diagnostic-"));
async function make(root, files) {
  for (const [name, text] of Object.entries(files)) {
    const path = resolve(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
}

let gaps = 0;
function check(id, label, actual, expected) {
  const ok = isDeepStrictEqual(actual, expected);
  if (!ok) gaps++;
  console.log(ok ? "ok " : "GAP", id, label, JSON.stringify(actual), ok ? "" : "expected " + JSON.stringify(expected));
}

async function fixture(name) {
  const projectPath = resolve(dir, name);
  if (smallCases[name]) {
    const pkg = { name, dependencies: { "@nestjs/common": "11.0.0", "@nestjs/core": "11.0.0", "fixture-helper": "1.0.0" } };
    await make(projectPath, { "package.json": JSON.stringify(pkg), ...smallCases[name] });
  } else {
    await cp("tests/fixtures/" + name, projectPath, { recursive: true, filter: p => !p.endsWith(".atlas") });
  }
  return scanProject({ projectPath });
}

const { graph, risks, outputPath } = await fixture("nest-app");
const catalog=await readCatalog(outputPath);
const packed=await readFlow(outputPath);
const id = "route:POST:/api/users";
const index = buildRequestIndex(graph);
const post = requestFlow(index, id);
check("R01", "users.service.ts", post.steps.slice(-3).map(s => s.evidence[0].lines[0]), [10, 11, 12]);
check("R01", "viewer includes unrelated Post", requestFlow(packed,id).steps.some(s => s.target === "table:Post"), false);
check("R02", "DELETE at users.controller.ts:28 uses service", risks.some(r => r.type === "route-without-service" && r.nodeId === "route:DELETE:/api/users/:id"), false);
check("R03", "four parameters at hidden-links.ts:29", risks.some(r => r.type === "too-many-dependencies" && r.nodeId === "service:CheckoutService"), false);
const direct = await fixture("direct");
check("R04", "only direct access at src/main.ts:5", direct.risks.filter(r => r.type === "controller-database-access").map(r => r.nodeId), ["controller:OrdersController"]);
const merged = mergeRuntimeEvidence(graph, [{ from: id, to: "method:UsersController.create", type: "handles", count: 1 }]);
check("R05", "profiles foreign keys", merged.edges.filter(e => e.from === "table:profiles" && e.type === "references")
  .flatMap(e => e.metadata.sourceColumns).sort(), ["invited_user_id", "user_id"]);
check("R06", "viewer risk count", catalog.nodes.filter(n=>n.type==="risk").length, risks.length);
const routes = (result) => result.graph.nodes.filter(n => n.type === "route").map(n => n.label).sort();
check("R07", "src/main.ts:3-8", routes(await fixture("routes")), ["GET /items", "GET /orders/active", "GET /orders/known", "GET /products"]);
check("R08", "apps/*/main.ts:3 without test-only route", routes(await fixture("apps")), ["GET /admin/orders", "GET /store/orders"]);
check("R09", "POST path includes DELETE", post.steps.some(s => s.target.includes("DELETE")), false);
const topic = "message_topic:orders.created";
check("R10", "viewer publisher at async-flows.ts:17", catalog.edges.some(e=>e.to===topic && e.type==="publishes_to" && e.from==="method:OrderPublisher.publishOrder"), true);
check("R10", "core publisher", new GraphQuery(graph).findAsyncFlow(topic).nodes.some(n => n.id === "method:OrderPublisher.publishOrder"), true);
const extra = await fixture("extensions");
check("R10", "deferred queue callback treated as immediate", extra.graph.edges.some(e => e.type === "calls" && e.from === "method:QueueService.start" && e.to === "method:QueueService.run"), false);
check("R16", "GraphQL operations", extra.graph.nodes.filter(n => n.type === "graphql_operation").length, 3);
check("R07", "contract route at src/main.ts:18", routes(extra), ["GET /items"]);
const types = await fixture("request-branches");
check("R11", "inferred result", types.graph.nodes.find(n => n.label === "CheckService.ping").metadata.returnType, "string");
const builder = new GraphBuilder();
builder.addNode({ id: "a", type: "file", label: "a" });
builder.addEdge({ from: "a", type: "imports", to: "b" });
builder.addNode({ id: "b", type: "file", label: "b" });
check("R12", "deferred edge count", builder.edges.size, 1);
const missing = await fixture("imports");
const projectPath = resolve(dir, "imports");
await make(projectPath, {
  "node_modules/fixture-helper/package.json": '{"name":"fixture-helper","version":"1.0.0","types":"index.d.ts"}',
  "node_modules/fixture-helper/index.d.ts": "export declare function lookup(name: string): string;",
});
const imports = result => result.graph.edges.filter(e => e.type === "imports" && e.from === "file:src/main.ts").map(e => e.to);
check("R12", "absent package", imports(missing).length, 1);
for (const incremental of [true, false]) {
  const installed = await scanProject({ projectPath, incremental });
  check("R12", "installed package, cache=" + incremental, imports(installed), imports(missing));
}
console.log("Open differences:", gaps);
if (gaps && process.argv.includes("--strict")) process.exitCode = 1;
