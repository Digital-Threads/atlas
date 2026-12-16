import { readCatalog } from "./fixtures/offline.mjs";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { detectRisks, GraphBuilder, scanProject } from "../dist/index.js";
import { smallCases } from "./fixtures/analyzer-cases.mjs";

async function scan(source) {
  const projectPath = await mkdtemp(resolve(tmpdir(), "atlas-risk-"));
  if (source) {
    await mkdir(resolve(projectPath, "src"));
    await writeFile(resolve(projectPath, "src/main.ts"), source);
    await writeFile(resolve(projectPath, "package.json"), JSON.stringify({ dependencies: { "@nestjs/core": "11", "@nestjs/common": "11" } }));
  } else {
    await cp("tests/fixtures/nest-app", projectPath, { recursive: true, filter: p => !p.endsWith(".atlas") });
  }
  return scanProject({ projectPath });
}

test("controller helpers reach service calls, DI evidence is counted once and risk totals agree", async () => {
  const { outputPath, risks } = await scan();
  const has = (type, id) => risks.some(r => r.type === type && r.nodeId === id);
  assert.equal(has("route-without-service", "route:DELETE:/api/users/:id"), false);
  assert.equal(has("too-many-dependencies", "service:CheckoutService"), false);
  assert.equal(has("missing-container-probes", "container:atlas-api:migrate:production"), false);
  const viewer = await readCatalog(outputPath);
  assert.deepEqual(viewer.nodes.filter(n=>n.type==="risk").map(n=>n.id).sort(),risks.map(r=>r.id).sort());
  assert.equal(viewer.nodes.filter(n => n.type === "risk").length, risks.length);
});

test("count distinct constructor parameters even if they share one type", async () => {
  const params = n => Array.from({ length: n }, (_, i) => "private p" + i + ": Dependency").join(",");
  const { risks } = await scan(`import { Injectable } from "@nestjs/common";
@Injectable() class Dependency {}
@Injectable() class FiveService { constructor(` + params(5) + `) {} }
@Injectable() class SixService { constructor(` + params(6) + `) {} }`);
  const found = risks.filter(r => r.type === "too-many-dependencies");
  assert.deepEqual(found.map(r => r.nodeId), ["service:SixService"]);
  assert.equal(found[0].metadata.parameters.length, 6);
});

test("direct ORM calls retain the source line while service-owned reads stay out of the controller rule", async () => {
  const { risks, graph } = await scan(smallCases.direct["src/main.ts"]);
  const direct = risks.filter(r => r.type === "controller-database-access");
  assert.deepEqual(direct.map(r => r.nodeId), ["controller:OrdersController"]);
  assert.equal(direct[0].metadata.evidence.file, "src/main.ts");
  assert.equal(direct[0].metadata.evidence.startLine, 5);
  assert.equal(graph.nodes.find(n => n.id === direct[0].id).metadata.evidence.startLine, 5);
  assert.ok(!risks.some(r => r.nodeId === "route:GET:/proxy" && r.type === "route-without-service"));
});

test("a local cycle with no service terminates and stays flagged", async () => {
  const { risks } = await scan(`import { Controller, Get } from "@nestjs/common";
@Controller("loop") class LoopController {
  @Get() first() { return this.second(); }
  second() { return this.first(); }
}`);
  assert.ok(risks.some(r => r.type === "route-without-service" && r.nodeId === "route:GET:/loop"));
});

test("probe guidance applies to long-lived Kubernetes containers, while jobs still need resources", () => {
  const builder = new GraphBuilder();
  for (const id of ["Job", "Deployment"]) {
    builder.addNode({ id, type: "deployment", label: id, metadata: { kind: id } });
  }
  for (const [name, kind] of [["setup", "Job"], ["init", "Deployment"], ["api", "Deployment"], ["ready", "Deployment"]]) {
    builder.addNode({ id: name, label: name, type: "container", framework: "kubernetes",
      metadata: { initContainer: name === "init", readinessProbe: name === "ready", livenessProbe: name === "ready" } });
    builder.addEdge({ from: kind, to: name, type: "contains" });
  }
  const risks = detectRisks(builder.toGraph({ name: "jobs", root: ".", detectedStacks: [], createdAt: "" }));
  assert.deepEqual(risks.filter(r => r.type === "missing-container-probes").map(r => r.nodeId), ["api"]);
  assert.equal(risks.filter(r => r.type === "missing-container-resources").length, 4);
});
