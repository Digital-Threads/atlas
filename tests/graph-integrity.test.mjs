import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { GraphBuilder, mergeRuntimeEvidence, scanProject } from "../dist/index.js";
import { smallCases } from "./fixtures/analyzer-cases.mjs";

const project = { name: "integrity", root: ".", detectedStacks: [], createdAt: new Date(0).toISOString() };

test("pending links resolve once in either order and missing endpoints are listed outside valid edges", () => {
  for (const ids of [["a", "b"], ["b", "a"]]) {
    const builder = new GraphBuilder();
    const edge = { from: "a", type: "imports", to: "b" };
    assert.equal(builder.addEdge(edge), null);
    builder.addEdge({ ...edge, id: "custom" });
    builder.addEdge({ ...edge, to: "c" });
    for (const id of ids) builder.addNode({ id, type: "file", label: id });
    const graph = builder.toGraph(project);
    assert.deepEqual(graph.edges, [{ ...edge, id: "custom" }]);
    assert.deepEqual(graph.unresolvedEdges, [{ ...edge, to: "c", missing: ["c"] }]);
    assert.deepEqual(builder.validate(), []);
    builder.addNode({ id: "c", type: "file", label: "c" });
    assert.equal(builder.edges.size, 2);
    assert.equal(builder.toGraph(project).unresolvedEdges, undefined);
  }
});

test("parallel foreign keys and repeated source sites survive runtime enrichment without guessing a column", () => {
  const builder = new GraphBuilder();
  for (const id of ["profiles", "users"]) builder.addNode({ id, type: "table", label: id });
  const event = { from: "profiles", type: "references", to: "users" };
  for (const column of ["user_id", "invited_user_id"]) {
    builder.addEdge({ ...event, label: "references#" + column, metadata: { sourceColumns: [column] } });
  }
  const call = { from: "profiles", type: "calls", to: "users" };
  builder.addEdge({ ...call, label: "calls", metadata: { callSites: [{ offset: 1 }, { offset: 20 }] } });
  const graph = builder.toGraph(project);
  const before = structuredClone(graph);
  const merged = mergeRuntimeEvidence(graph, [call]);
  assert.deepEqual(structuredClone(graph), before);
  assert.equal(merged.edges.length, 3);
  assert.deepEqual(merged.edges.find(e => e.type === "calls").metadata.callSites.map(s => s.offset), [1, 20]);
  const observed = mergeRuntimeEvidence(merged, [event]);
  const foreignKeys = observed.edges.filter(e => e.metadata?.sourceColumns);
  assert.equal(foreignKeys.length, 2);
  assert.ok(foreignKeys.every(e => !e.metadata.runtimeObserved));
  assert.equal(observed.edges.filter(e => e.metadata?.ambiguousRelation).length, 1);
  const exact = mergeRuntimeEvidence(graph, [{ ...event, label: "references#user_id" }]);
  assert.equal(exact.edges.length, 3);
  assert.deepEqual(exact.edges.filter(e => e.metadata.runtimeObserved).map(e => e.label), ["references#user_id"]);
});

test("imports stay connected when a package resolves to installed types outside the snapshot", async () => {
  const projectPath = await mkdtemp(resolve(tmpdir(), "atlas-imports-"));
  async function make(files) {
    for (const [file, text] of Object.entries(files)) {
      const path = resolve(projectPath, file);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text);
    }
  }
  await make({
    "package.json": JSON.stringify({ dependencies: { "@nestjs/core": "11", "@nestjs/common": "11", "fixture-helper": "1" } }),
    ...smallCases.imports,
    "src/main.ts": 'import { helper } from "./helper";\n' + smallCases.imports["src/main.ts"],
    "src/helper.ts": "export const helper = 42;",
  });
  async function check(incremental) {
    const { graph } = await scanProject({ projectPath, incremental });
    const targets = graph.edges.filter(e => e.type === "imports" && e.from === "file:src/main.ts").map(e => e.to).sort();
    assert.deepEqual(targets, ["file:src/helper.ts", "library:fixture-helper"]);
    assert.ok(!graph.unresolvedEdges?.some(e => e.to.includes("node_modules")));
  }
  await check(true);
  await make({
    "node_modules/fixture-helper/package.json": '{"name":"fixture-helper","version":"1.0.0","types":"index.d.ts"}',
    "node_modules/fixture-helper/index.d.ts": "export declare function lookup(name: string): string;",
  });
  await check(true);
  await check(false);
});
