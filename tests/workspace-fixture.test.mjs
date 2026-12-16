import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { buildRequestIndex, scanProject } from "../dist/index.js";
import { roots, expected } from "./fixtures/workspace.mjs";

test("workspace fixture keeps each single-root scan isolated even with identical paths and classes", async () => {
  const parent = await mkdtemp(resolve(tmpdir(), "atlas-workspace-"));
  assert.equal(Object.keys(roots).length, expected.R38.projects);
  for (const [id, files] of Object.entries(roots)) {
    const pkg = JSON.stringify({ name: id, dependencies: { "@nestjs/core": "11.0.0", "@nestjs/common": "11.0.0" } });
    for (const [file, source] of Object.entries({ "package.json": pkg, ...files })) {
      const output = resolve(parent, id, file);
      await mkdir(dirname(output), { recursive: true });
      await writeFile(output, source);
    }
  }
  for (const [id, files] of Object.entries(roots)) {
    const { graph } = await scanProject({ projectPath: resolve(parent, id) });
    const index = buildRequestIndex(graph);
    assert.ok(graph.nodes.filter(n => n.type === "file").every(n => n.file === "package.json" || n.file in files));
    assert.equal(index.routes.some(r => r.label === expected.R29.local), expected.R29.distinct.includes(id));
    if (id === "gateway") assert.ok(!JSON.stringify(index).includes("archived"));
  }
  assert.deepEqual(expected.R32.path.map(([id, file, n]) => roots[id][file].split("\n")[n - 1].trim()), [
    "return rpc.list({});", "service Catalog { rpc List(Empty) returns (Page); }", 'list() { return { title: "item" }; }',
  ]);
});
