import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rename, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { buildRequestIndex, requestFlow, scanProject } from "../dist/index.js";

async function fixture(name) {
  const projectPath = await mkdtemp(resolve(tmpdir(), "atlas-request-"));
  await cp("tests/fixtures/" + name, projectPath, { recursive: true, filter: p => !p.endsWith(".atlas") });
  const { graph, outputPath } = await scanProject({ projectPath });
  const index = buildRequestIndex(graph);
  const data = await readFile(resolve(outputPath, "viewer/flow-data.js"), "utf8");
  assert.deepEqual(JSON.parse(data.slice("window.__ATLAS_FLOW__=".length, -2)), JSON.parse(JSON.stringify(index)));
  assert.ok(!data.includes(projectPath));
  return { index, projectPath, outputPath };
}

test("HTTP explorer follows call sites, keeps data effects inferred and excludes structural relations", async () => {
  const { index, projectPath } = await fixture("nest-app");
  const post = requestFlow(index, "route:POST:/api/users");
  assert.equal(post.status, "complete");
  assert.deepEqual(post.steps.map(s => [s.kind, s.label, s.evidence[0].lines[0]]), [
    ["entry", "POST /api/users", 14], ["handler", "UsersController.create", 14],
    ["call", "UsersService.create", 18], ["external", "api.example.com", 10],
    ["config", "EXAMPLE_API_KEY", 11], ["write", "User", 12],
  ]);
  assert.equal(post.steps[3].awaited, true);
  assert.equal(post.steps[5].condition, "api.example.com");
  assert.deepEqual(post.steps[5].evidence.map(e => e.kind), ["source", "inferred"]);
  assert.equal(post.steps[5].edgeIds.length, 2);
  assert.equal(post.steps[5].parent, 2);
  for (const step of post.steps) {
    const { owner, file, lines: [n] } = step.evidence[0];
    const method = index.methods[owner];
    const source = (await readFile(resolve(projectPath, file), "utf8")).split(/\r?\n/);
    assert.equal(method.code.split(/\r?\n/)[n - method.line].trim(), source[n - 1].trim());
  }
  const del = requestFlow(index, "route:DELETE:/api/users/:id");
  assert.deepEqual(del.steps.slice(2).map(s => s.label), ["UsersController.removeUser", "UsersService.findAll", "User"]);
  assert.equal(del.steps.at(-1).kind, "read");
  assert.equal(del.steps.at(-1).inferred, true);
  assert.equal(requestFlow(index, "missing").status, "not_found");
  const route = index.routes.find(r => r.id === "route:POST:/api/users");
  route.handlers.push(index.routes.find(r => r.id === "route:GET:/api/users").handlers[0]);
  assert.deepEqual(requestFlow(index, route.id), { status: "ambiguous", steps: [], warnings: ["multiple_handlers"] });
  assert.equal(requestFlow(index, route.id, 80, route.handlers[0].target).steps.at(-1).kind, "write");
  assert.equal(requestFlow(index, route.id, 80, route.handlers[1].target).steps.at(-1).kind, "read");
  assert.equal(requestFlow(index, route.id, 80, "missing").steps.length, 0);
});

test("preserves repeated sites, limits recursion and isolates callbacks and failures", async () => {
  const { index } = await fixture("request-branches");
  const get = (path, limit) => requestFlow(index, "route:GET:/jobs" + path, limit);
  const steps = get("").steps.slice(2);
  assert.deepEqual(steps.map(s => s.evidence[0].lines[0]), [15, 17, 18]);
  assert.notEqual(steps[0].id, steps[1].id);
  assert.deepEqual(steps[0].edgeIds, steps[1].edgeIds);
  assert.equal(steps[2].label, "REAL_SETTING");
  assert.deepEqual(get("/retry").steps.slice(2).map(s => s.label), ["WorkerService.run"]);
  assert.deepEqual(get("/queue").warnings, ["separate_branch"]);
  assert.equal(get("/queue").steps.length, 2);
  const branch=(path,via)=>requestFlow(index,"route:GET:/jobs"+path,80,undefined,via);
  assert.deepEqual(branch("/queue",[0]).steps.slice(2).map(s=>[s.branch,s.label]),[["callback","WorkerService.run"]]);
  assert.deepEqual(branch("/retry",[1]).steps.slice(2).map(s=>[s.branch,s.label]),[["catch","WorkerService.log"]]);
  assert.equal(branch("/retry",[0]).status,"not_found");
  assert.equal(branch("/retry",[2]).status,"not_found");
  assert.equal(get("/unknown").status, "partial");
  assert.deepEqual(get("/parallel").steps.slice(2).map(s => s.order), ["parallel", "parallel"]);
  assert.deepEqual(get("/cycle").warnings, ["cycle"]);
  assert.equal(get("/cycle").steps.at(-1).cycle,true);
  assert.deepEqual(get("", 3).warnings, ["limit"]);
});

test("cached scans restore the request explorer and safely serialize project names", async () => {
  const { projectPath, outputPath } = await fixture("request-branches");
  const html = resolve(outputPath, "viewer/flow.html");
  const original = await readFile(html, "utf8");
  await rename(html, html + ".saved");
  assert.equal((await scanProject({ projectPath })).metadata.cacheHit, true);
  assert.equal(await readFile(html, "utf8"), original);
  await writeFile(resolve(projectPath, "package.json"), JSON.stringify({ name: "</script><script>bad()</script>" }));
  await scanProject({ projectPath });
  const data = await readFile(resolve(outputPath, "viewer/flow-data.js"), "utf8");
  assert.ok(!data.includes("<script>"));
  assert.equal(JSON.parse(data.slice("window.__ATLAS_FLOW__=".length, -2)).project, "</script><script>bad()</script>");
});

test("return types are separate from function signatures even with unresolved imports", async () => {
  const { outputPath } = await fixture("request-branches");
  const graph = JSON.parse(await readFile(resolve(outputPath, "graph.json"), "utf8"));
  const byLabel = label => graph.nodes.find(n => n.label === label).metadata;
  for (const name of ["CheckService.ping", "CheckService.explicit", "CheckService.handle", "status"]) {
    assert.equal(byLabel(name).returnType, "string", name);
  }
  assert.equal(byLabel("CheckService.absent").returnType, "UnknownDto");
  assert.deepEqual(byLabel("CheckService.handle").parameters, [{ name: "dto", type: "ExampleDto" }]);
  const fields = graph.edges.find(e => e.type === "validates" && e.from === "method:CheckService.handle").metadata.fields;
  assert.deepEqual(fields.map(f => f.type), ["string", "number"]);
});

test("a project can override the theme without a rebuild or losing edits on rescan", async () => {
  const { projectPath, outputPath } = await fixture("request-branches");
  const theme = resolve(outputPath, "viewer/theme.css");
  const overrides = resolve(outputPath, "viewer/theme.local.css");
  const css = ":root { --accent: #9b315f; }";
  await writeFile(overrides, css);
  await rename(theme, theme + ".saved");
  assert.equal((await scanProject({ projectPath })).metadata.cacheHit, true);
  assert.equal(await readFile(overrides, "utf8"), css);
  assert.match(await readFile(theme, "utf8"), /--accent:/);
  await scanProject({ projectPath, incremental: false });
  assert.equal(await readFile(overrides, "utf8"), css);
  await rename(overrides, overrides + ".saved");
  await scanProject({ projectPath });
  assert.match(await readFile(overrides, "utf8"), /:root/);
});
