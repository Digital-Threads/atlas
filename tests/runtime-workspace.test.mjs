import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { buildRequestIndex, mergeRuntimeEvidence, mergeRuntimeTrace, requestFlow, scanWorkspace } from "../dist/index.js";
import { combined } from "./fixtures/combined.mjs";

test("replacing a runtime batch restores static sites, rejects mixed revisions and preserves the last good snapshot",async()=>{
  const {workspace,dir} = await combined();
  const {graph,outputPath} = await scanWorkspace({workspace});
  const path = resolve(outputPath,"runtime.jsonl");
  const snapshot = () => readFile(resolve(outputPath,"graph.json"),"utf8");
  const edge = graph.edges.find(e=>e.type==="calls" && e.metadata?.workspaceLink?.protocol==="grpc");
  const {from,to,type} = edge;
  const event = {from,to,type,workspaceRevision:graph.workspace.revision, schemaVersion:1,
    metadata:{ callSites:[], workspaceLink:{status:"unresolved"} }};
  const merge = async (...events)=>{
    await writeFile(path,events.map(e=>typeof e==="string"?e:JSON.stringify(e)).join("\n"));
    return mergeRuntimeTrace(dir,outputPath);
  };
  const first = await merge(event);
  const repeat = await merge(event);
  assert.equal(first.metadata.runtimeMergedAt,repeat.metadata.runtimeMergedAt);
  const cumulative = await merge(event,{...event,count:2});
  const enriched = cumulative.graph.edges.find(e=>e.id===edge.id);
  assert.equal(enriched.metadata.runtimeObservations,3);
  assert.deepEqual(enriched.metadata.callSites,JSON.parse(JSON.stringify(edge.metadata.callSites)));
  assert.equal(enriched.metadata.workspaceLink.status,"linked");
  const flow = requestFlow(buildRequestIndex(cumulative.graph),"gateway::route:GET:/pages");
  assert.equal(flow.steps.at(-1).observations,3);
  const previous = await snapshot();
  for(const bad of [
    "{", {}, {...event,count:-1}, {...event,schemaVersion:2}, {...event,type:"oops"},
    {...event,from:"method:PageController.list"}, {...event,workspaceRevision:undefined},
    {...event,workspaceRevision:"0".repeat(64)},
  ]) {
    await assert.rejects(merge(bad,event),/Invalid runtime|workspace revision|exact node/);
    assert.equal(await snapshot(),previous);
  }
  const other = graph.edges.find(e=>e.type==="handles");
  const next = await merge({from:other.from,type:other.type,to:other.to,workspaceRevision:graph.workspace.revision});
  assert.deepEqual(next.graph.edges.find(e=>e.id===edge.id),JSON.parse(JSON.stringify(edge)));
  assert.equal(next.metadata.runtimeEvents,1);
  await writeFile(resolve(outputPath,"cache/graph.static.json"),"{}");
  await assert.rejects(merge(event),/Invalid static graph/);
});

test("a shortened method name cannot attach an observation to either of two implementations",()=>{
  const nodes = ["a","b"].map(id=>({id:"method:Demo.list@"+id,type:"method",metadata:{class:"Demo",method:"list"}}));
  assert.throws(()=>mergeRuntimeEvidence({nodes,edges:[]},[{from:"method:Demo.list",type:"calls",to:nodes[0].id}]),/Ambiguous/);
});

test("W07 · a cycle in two explicitly bound HTTP clients stops at the method already on the stack",async()=>{
  const {workspace,dir}=await combined();
  const file=resolve(dir,"cms/src/main.ts");
  const body=await readFile(file,"utf8");
  await writeFile(file,body.replace("return [];","return fetch('https://gateway.invalid/pages/cms');"));
  const {graph}=await scanWorkspace({workspace});
  const request=requestFlow(buildRequestIndex(graph),"gateway::route:GET:/pages/cms");
  assert.equal(request.status,"partial");
  assert.deepEqual(request.steps.filter(s=>s.remote).map(s=>s.remote.destination),["cms","gateway"]);
  assert.equal(request.steps.at(-1).cycle,true);
  assert.ok(request.warnings.includes("cycle"));
});

test("W07 · runtime counts only annotate a unique configured relation and retain the active revision",async()=>{
  const {workspace,dir}=await combined();
  const file=resolve(dir,"gateway/src/main.ts");
  const body=await readFile(file,"utf8");
  await writeFile(file,body.replace("return rpc.list({});","await rpc.list({});\n    return rpc.list({});").replace("@Get() list()","@Get() async list()"));
  const {graph}=await scanWorkspace({workspace});
  const rpc=g=>g.workspace.links.find(l=>l.protocol==="grpc");
  const event={from:rpc(graph).caller,to:rpc(graph).handler,type:"calls",count:4,workspaceRevision:graph.workspace.revision};
  const merged=mergeRuntimeEvidence(graph,[event]);
  assert.equal(rpc(merged).observations,4);
  assert.equal(rpc(graph).observations,undefined);
  const request=requestFlow(buildRequestIndex(merged),"gateway::route:GET:/pages");
  assert.deepEqual(request.steps.filter(s=>s.remote).map(s=>s.remote.site.startLine),[7,8]);
  assert.ok(request.steps.filter(s=>s.remote).every(s=>s.observations===undefined));
  const other={...event,to:"archive::method:PageController.list"};
  const unmatched=mergeRuntimeEvidence(graph,[other]);
  assert.equal(rpc(unmatched).observations,undefined);
  assert.equal(rpc(unmatched).handler,rpc(graph).handler);
  assert.ok(unmatched.workspace.issues.includes("unmatched_runtime 1"));
  assert.equal(unmatched.workspace.unmatchedRuntime[0].to,other.to);
  assert.ok(!unmatched.edges.some(e=>e.from===other.from && e.to===other.to && e.type==="calls"));
});
