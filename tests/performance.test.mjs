import { readCatalog } from "./fixtures/offline.mjs";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import test from "node:test";
import { scaleSources } from "./fixtures/scale.mjs";
import { writeSources } from "./fixtures/scan-source.mjs";
import { GraphQuery, indexCatalog, scanProject } from "../dist/index.js";

test("scans the documented upper-bound NestJS fixture in under 30 seconds", async () => {
  const project = await mkdtemp(resolve(tmpdir(), "atlas-scale-"));
  await writeSources(project, scaleSources());

  const started = performance.now();
  const result = await scanProject({ projectPath: project });
  const duration = performance.now() - started;
  assert.ok(duration < 30_000, `scan took ${Math.round(duration)}ms`);
  assert.equal(result.graph.stats.byNodeType.controller, 100);
  assert.equal(result.graph.stats.byNodeType.service, 300);
  assert.equal(result.graph.stats.byNodeType.route, 1000);
  assert.ok(result.graph.stats.totalNodes >= 4000);

  const parseStarted = performance.now();
  JSON.parse(await readFile(resolve(project, ".atlas/viewer/graph.json"), "utf8"));
  assert.ok(performance.now() - parseStarted < 3000, "viewer graph JSON should parse in under 3 seconds");

  const viewerStarted = performance.now();
  const catalog=indexCatalog(await readCatalog(result.outputPath));
  assert.equal(catalog.nodes.size,result.graph.nodes.length);
  assert.equal(catalog.edges.length,result.graph.edges.length);
  assert.ok(performance.now()-viewerStarted < 3000,"the packaged catalog should load and index in under three seconds");
});

test("reuses unchanged analysis and invalidates it when source files change", async () => {
  const project = await mkdtemp(resolve(tmpdir(), "atlas-incremental-"));
  const src = resolve(project, "src");
  await mkdir(src, { recursive: true });
  await writeFile(resolve(project, "package.json"), JSON.stringify({ name: "atlas-incremental" }));
  const source = resolve(src, "index.ts");
  await writeFile(source, "export const first = true;\n");

  const first = await scanProject({ projectPath: project });
  assert.equal(first.metadata.cacheHit, false);
  assert.ok(first.metadata.filesHashed >= 2);
  await writeFile(resolve(project, ".atlas/viewer/index.html"), "stale viewer");
  const metadataPath = resolve(project, ".atlas/metadata.json");
  const staleMetadata = JSON.parse(await readFile(metadataPath, "utf8"));
  staleMetadata.viewerFingerprint = "previous-atlas-build";
  await writeFile(metadataPath, JSON.stringify(staleMetadata));

  const warmStarted = performance.now();
  const warm = await scanProject({ projectPath: project });
  assert.equal(warm.metadata.cacheHit, true);
  assert.equal(warm.metadata.filesHashed, 0);
  assert.ok(warm.metadata.filesReused >= 2);
  assert.ok(performance.now() - warmStarted < 3000, "warm scan should finish in under 3 seconds");
  assert.equal(JSON.stringify(warm.graph), JSON.stringify(first.graph));
  assert.match(
    await readFile(resolve(project, ".atlas/viewer/index.html"), "utf8"),
    /data-view="system"/,
    "a cache hit must still refresh viewer assets after an Atlas upgrade",
  );

  await writeFile(source, "export const first = true;\nexport const second = true;\n");
  const changed = await scanProject({ projectPath: project });
  assert.equal(changed.metadata.cacheHit, false);
  assert.ok(changed.metadata.filesHashed >= 1);

  const forced = await scanProject({ projectPath: project, incremental: false });
  assert.equal(forced.metadata.cacheHit, false);
  assert.ok(forced.metadata.filesHashed >= 2);
});

test("serves repeated graph queries from indexes on a large graph", () => {
  const nodes = Array.from({ length: 20_000 }, (_, index) => ({
    id: `service:Service${index}`,
    type: "service",
    label: `Service ${index}`,
    source: "ast",
    confidence: 1,
  }));
  const edges = Array.from({ length: 50_000 }, (_, index) => ({
    id: `edge:${index}`,
    from: `service:Service${index % nodes.length}`,
    to: `service:Service${(index * 17 + 1) % nodes.length}`,
    type: "calls",
    source: "ast",
    confidence: 1,
  }));
  const graph = {
    version: "0.3.0",
    project: { name: "query-scale", root: ".", detectedStacks: ["nestjs"], createdAt: new Date().toISOString() },
    nodes,
    edges,
    stats: { totalNodes: nodes.length, totalEdges: edges.length, byNodeType: { service: nodes.length }, byEdgeType: { calls: edges.length } },
  };

  const started = performance.now();
  const query = new GraphQuery(graph);
  let relationships = 0;
  for (let index = 0; index < 20_000; index += 1) {
    relationships += query.getIncoming(`service:Service${index}`).length;
    relationships += query.getOutgoing(`service:Service${index}`).length;
  }
  const duration = performance.now() - started;
  assert.equal(relationships, edges.length * 2);
  assert.ok(duration < 2000, `indexed graph queries took ${Math.round(duration)}ms`);

  let target = 0;
  for (let step = 0; step < 10; step += 1) target = (target * 17 + 1) % nodes.length;
  const pathStarted = performance.now();
  const path = query.findPath("service:Service0", `service:Service${target}`, "outgoing", 12);
  const pathDuration = performance.now() - pathStarted;
  assert.equal(path.nodes[0].id, "service:Service0");
  assert.equal(path.nodes.at(-1).id, `service:Service${target}`);
  assert.ok(pathDuration < 1000, `indexed path search took ${Math.round(pathDuration)}ms`);
});
