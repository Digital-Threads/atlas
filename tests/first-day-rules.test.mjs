import assert from "node:assert/strict";
import test from "node:test";
import { GraphBuilder, impactMarkdown, buildCatalog, buildRequestIndex, getImpact, indexCatalog, requestFlow } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";
import { libraryProject } from "./fixtures/library-project.mjs";

test("One proof per entry and kind retains callers beyond the path sample and honors project boundaries",()=>{
  const builder=new GraphBuilder();
  const add=(id,type,projectId="library")=>builder.addNode({id,label:id,type,metadata:{projectId}});
  const edge=(from,to,type,metadata)=>builder.addEdge({from,to,type,metadata});
  add("books","table");
  add("module","module");
  add("binding","provider");
  add("lending","service");
  add("store","method");
  add("loan","method");
  add("reserve","method");
  edge("module","binding","provides");
  edge("binding","lending","references",{providerStrategy:"useClass"});
  edge("lending","store","has_method");
  edge("store","books","writes");
  edge("store","books","reads");
  edge("loan","store","calls");
  edge("reserve","store","calls");
  for(let i=0;i<1010;i++){
    const id="route"+i;
    add(id,"route",i===1009?"campus":"library");
    edge(id,"loan","handles");
    edge(id,"reserve","handles");
  }
  const catalog=indexCatalog(buildCatalog(builder.toGraph({name:"bookstore",root:".",createdAt:"",detectedStacks:[]})));
  const entries=getImpact(catalog,"books",{entryProofsOnly:true});
  assert.equal(entries.paths.length,2020);
  assert.ok(!entries.warnings.includes("limit"));
  assert.match(impactMarkdown(entries),/One example per discovered entry/);
  const scope=getImpact(catalog,"module",{project:"campus",entryProofsOnly:true});
  assert.deepEqual(scope.paths.map(p=>p.path),[["route1009","loan","store","lending","binding","module"]]);
  assert.ok(scope.paths[0].inferred);
  assert.equal(getImpact(catalog,"module",{depth:2,entryProofsOnly:true}).paths.length,0);
});

test("Late conditions stay searchable and redacted in long methods and functions",async()=>{
  const {graph}=await scanSource({"src/library.ts": `
    export const rule=()=>{ /* ${"x".repeat(4500)} */ return {token:"private-key-value",state:LoanState.CLOSED}; };
    @Controller("returns") class Returns {
      @Post() submit(){ /* ${"x".repeat(4600)} */ return rule().state===LoanState.CLOSED; }
    }`});
  for(const name of ["Returns.submit","rule"]){
    const code=graph.nodes.find(n=>n.label===name).metadata.sourcePreview;
    assert.ok(code.includes("LoanState.CLOSED"));
    assert.ok(!code.includes("private-key-value"));
  }
});

test("Trace named TypeScript callables through barrels, aliases and namespace imports without name guesses", async ()=>{
  const {graph}=await libraryProject();
  const index=buildRequestIndex(graph);
  const route=label=>index.routes.find(r=>r.label===label).id;
  const steps=label=>requestFlow(index,route(label)).steps;
  const names=steps("POST /loans").map(s=>s.label);
  assert.deepEqual(names.slice(1),["LibraryController.apply","LibraryService.create","eligible","withinLimit","eligible","withinLimit"]);
  assert.equal(steps("GET /loans").at(-1).label,"withinLimit");
  assert.ok(steps("GET /loans/cycle").at(-1).cycle);
  const helpers=graph.nodes.filter(n=>n.type==="function");
  assert.ok(!helpers.some(n=>["inTestOnly","dynamic"].includes(n.label)));
  assert.equal(helpers.filter(n=>n.label==="eligible").length,2);
  assert.ok(!graph.edges.some(e=>/\.(hidden|wrong|indirect)$/.test(e.from) && e.to.startsWith("function:")));
  const id=steps("POST /loans")[3].target;
  assert.ok(id.includes("policy.ts"));
  assert.equal(index.methods[id].helper,true);
  assert.ok(steps("POST /loans")[3].guards?.length);
  assert.match(index.methods[id].code,/withinLimit/);
  const catalog=indexCatalog(buildCatalog(graph));
  const affected=target=>getImpact(catalog,target).groups.flatMap(g=>g.entries).sort();
  assert.deepEqual(affected(id),[route("POST /loans")]);
  assert.deepEqual(affected(graph.nodes.find(n=>n.label==="LendingModule" && n.type==="module").id),
    ["POST /loans","GET /loans","GET /loans/cycle"].map(route).sort());
});

test("all entries finds deep callers, contracts and distinct asynchronous producers across cycles",()=>{
  const builder=new GraphBuilder();
  const add=(id,type,metadata)=>builder.addNode({id,label:id,type,metadata,
    sourceLocation:{file:"worker.ts",startLine:1,endLine:1}});
  const edge=(from,to,type,job)=>builder.addEdge({from,to,type,metadata:{job}});
  add("books","table");
  for(let i=0;i<64;i++){
    add("method"+i,"method");
    edge("method"+i,i?"method"+(i-1):"books",i?"calls":"writes");
  }
  edge("method1","method4","calls");
  for(let i=0;i<205;i++){
    add("route"+i,"route");
    edge("route"+i,"method63","handles");
  }
  add("receiver","method",{integrations:[{kind:"receive"}]});
  add("rpc","method",{grpc:{service:"Library",rpc:"Write",line:1}});
  for(const name of ["receiver","rpc"]) edge(name,"method1","calls");
  add("worker","queue");
  edge("worker","method1","delivers_to","update");
  for(const name of ["schedule","mismatch"]){
    add(name,"scheduled_job");
    edge(name,"worker","schedules",name==="schedule"?"update":"other");
  }
  const catalog=indexCatalog(buildCatalog(builder.toGraph({name:"library",root:".",createdAt:"",detectedStacks:[]})));
  const result=getImpact(catalog,"books",{allEntries:true,depth:2,limit:5});
  assert.equal(result.paths.length,209);
  assert.deepEqual(result.warnings,["cycle"]);
  assert.equal(result.status,"complete");
  assert.equal(result.paths.filter(p=>p.kind==="write").length,208);
  assert.deepEqual(result.paths.filter(p=>p.kind==="publish").map(p=>p.source.id),["schedule"]);
  assert.equal(result.paths.find(p=>p.source.id==="route204").edgeIds.length,65);
  assert.match(impactMarkdown(result),/reachable entry/);
  assert.ok(getImpact(catalog,"books",{depth:32}).warnings.includes("depth"));
});
