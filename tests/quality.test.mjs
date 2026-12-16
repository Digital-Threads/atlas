import assert from "node:assert/strict";
import test from "node:test";
import { buildCatalog, detectRisks, indexCatalog, objectFindings, qualityFindings } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";
import { orders } from "./fixtures/system.mjs";

test("R09 keeps a POST, DELETE, the class and the method at the proof line separate",async()=>{
  const {graph,risks}=await scanSource(orders);
  const catalog=indexCatalog(buildCatalog(graph));
  const findings=qualityFindings(catalog);
  assert.equal(findings.length,risks.length);
  const post=catalog.nodes.get("route:POST:/orders/draft");
  const {direct,nearby}=objectFindings(findings,post);
  assert.deepEqual(direct.map(f=>f.target.id),[post.id]);
  assert.equal(direct[0].source.id,"method:OrdersController.draft");
  assert.ok(nearby.some(f=>f.target.id==="route:DELETE:/orders/:id"));
  const db=findings.find(f=>f.rule==="controller-database-access");
  assert.equal(db.target.type,"controller");
  assert.equal(db.source.id,"method:OrdersController.create");
  assert.equal(db.risk.line,10);
  assert.equal(objectFindings(findings,db.source).direct.length,0);
  assert.equal(objectFindings(findings,catalog.nodes.get("route:POST:/orders")).direct.length,0);
});

test("unknown, cross-project and ambiguous edges never manufacture a match",()=>{
  const nodes=["a","b"].map(id=>({id,project:id,label:"same",file:"src/a.ts",type:"method"}));
  const edges=[];
  for (const [id,targets] of [["none",[]],["cross",["b"]],["both",["a","b"]],["local",["a"]]]) {
    nodes.push({id,label:id,file:"src/a.ts",type:"risk",project:"a"});
    for(const to of targets) edges.push({id:id+to,from:id,to,type:"references"});
  }
  const findings=qualityFindings(indexCatalog({nodes,edges,revision:"test"}));
  assert.equal(findings.length,4);
  assert.deepEqual(objectFindings(findings,nodes[0]).direct.map(f=>f.risk.id),["local"]);
  assert.deepEqual(objectFindings(findings,nodes[1]),{direct:[],nearby:[]});
});

test("replica totals include zero and the compact catalog omits parameter data",()=>{
  const nodes=[0,1,2].map(replicas=>({id:String(replicas),label:"app",type:"deployment",framework:"kubernetes",
    metadata:{replicas,environment:"production"}}));
  const findings=detectRisks({nodes,edges:[]});
  assert.deepEqual(findings.map(f=>f.metadata.count),[0,1]);
  const catalog=buildCatalog({project:{},nodes:[{id:"risk",type:"risk",metadata:{riskType:"too-many-dependencies",
    parameters:["private-test-value"],unrelated:"private-test-value"}}],edges:[]});
  assert.equal(catalog.nodes[0].risk.count,1);
  assert.ok(!JSON.stringify(catalog).includes("private-test-value"));
});
