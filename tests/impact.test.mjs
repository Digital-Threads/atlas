import assert from "node:assert/strict";
import { cp, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { buildCatalog, indexCatalog, getImpact, impactMarkdown, scanProject, GraphBuilder } from "../dist/index.js";

test("impact retains reads, writes and related test imports, without following a foreign key", async () => {
  const projectPath = await mkdtemp(resolve(tmpdir(), "atlas-impact-"));
  await cp("tests/fixtures/nest-app", projectPath, { recursive: true, filter: p => !p.endsWith(".atlas") });
  const { graph, outputPath } = await scanProject({ projectPath });
  const index = indexCatalog(buildCatalog(graph));
  const raw = await readFile(resolve(outputPath, "viewer/catalog-data.js"), "utf8");
  assert.ok(!raw.includes(projectPath));
  const browser = indexCatalog(JSON.parse(JSON.parse(raw.slice("window.__ATLAS_CATALOG__=JSON.parse(".length, -3))));
  const table = getImpact(index, "table:User");
  assert.deepEqual(JSON.parse(JSON.stringify(getImpact(browser, "table:User"))), JSON.parse(JSON.stringify(table)));
  assert.ok(table.paths.some(p => p.kind === "write" && p.source.label === "POST /api/users" && p.inferred));
  assert.ok(table.paths.some(p => p.kind === "read" && p.source.label.startsWith("DELETE") && p.inferred));
  assert.ok(table.groups.find(g=>g.kind==="write").entries.includes("route:POST:/api/users"));
  assert.ok(!impactMarkdown(table,"write").includes("route:DELETE:"));
  assert.ok(!table.paths.some(p => p.path.includes("table:Post")));
  assert.ok(table.tests.some(t => t.file.includes("users.service.spec")));
  const column = getImpact(index, "column:User.email");
  assert.ok(column.paths.length > 0);
  assert.ok(column.paths.every(p => p.kind === "potential" && p.inferred));
  assert.ok(getImpact(index, "file:src/users.service.ts").paths.some(p => p.source.type === "route"));
  assert.match(impactMarkdown(table), /route:POST:\/api\/users/);
  assert.equal(getImpact(index, "missing").status, "not_found");
  assert.deepEqual(getImpact(index, "table:User", { limit: 1 }).warnings, ["limit"]);
});

test("alternative routes remain explainable and a cycle or depth limit is visible", () => {
  const builder = new GraphBuilder();
  for (const id of ["a", "b", "c", "d"]) builder.addNode({ id, label: id, type: "method" });
  for (const [from,to] of [["a","b"],["a","c"],["b","d"],["c","d"],["c","a"]]) builder.addEdge({from,to,type:"calls"});
  const index = indexCatalog(buildCatalog(builder.toGraph({name:"sample", root:".", createdAt:"", detectedStacks:[]})));
  const result = getImpact(index, "d");
  assert.equal(result.paths.filter(p => p.source.id === "a").length, 2);
  assert.deepEqual(result.warnings, ["cycle"]);
  assert.deepEqual(getImpact(index, "d", { depth: 1 }).warnings, ["depth"]);
});

test("many reads and repeated paths cannot hide a deeper write entrance", () => {
  for (const reverse of [false,true]) {
    const builder=new GraphBuilder();
    const add=(id,type="method")=>builder.addNode({id,label:id,type});
    const edge=(from,to,type="calls")=>builder.addEdge({from,to,type});
    add("Stock","table");
    add("GET /stock","route");
    add("POST /stock","route");
    add("list");
    edge("GET /stock","list","handles");
    const readers=()=>{
      for(let i=0;i<250;i++) {
        const name="read"+i;
        add(name);
        edge("list",name);
        edge(name,"Stock","reads");
      }
    };
    if (!reverse) readers();
    for(const id of ["start","reserve","commit","save"])add(id);
    edge("POST /stock","start","handles");
    edge("start","reserve");
    edge("reserve","commit");
    edge("commit","save");
    edge("save","Stock","writes");
    if (reverse) readers();
    const index=indexCatalog(buildCatalog(builder.toGraph({name:"sample",root:".",createdAt:"",detectedStacks:[]})));
    for (const limit of [2,200]) {
      const result=getImpact(index,"Stock",{limit});
      assert.ok(result.warnings.includes("limit"));
      assert.equal(result.paths.length,limit);
      assert.ok(result.paths.some(p=>p.source.id==="GET /stock" && p.kind==="read"));
      assert.deepEqual(result.paths.find(p=>p.source.id==="POST /stock" && p.kind==="write")?.path,
        ["POST /stock","start","reserve","commit","save","Stock"]);
    }
  }
});
