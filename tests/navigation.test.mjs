import assert from "node:assert/strict";
import test from "node:test";
import { GraphQuery, buildCatalog, indexCatalog, explorePath, traceRelations, traceBranch } from "../dist/index.js";

function fixture() {
  const nodes=["start","a","b","goal","isolated","queue","consumer","port","adapter"].map(id=>({
    id,label:id,type:["queue","port","adapter"].includes(id)?id:"method",
  }));
  const edges=[
    ["start","a","calls"], ["start","a","imports"], ["a","b","calls"], ["b","a","calls"],
    ["goal","b","reads"], ["start","goal","contains"],
    ["a","queue","enqueues","other"], ["b","queue","enqueues","send"], ["queue","consumer","delivers_to","send"],
    ["adapter","port","implements"],["isolated","queue","enqueues"],
  ].map(([from,to,type,job],i)=>({from,to,type,id:"e"+i,metadata:{job}}));
  const graph={project:{createdAt:"test"},nodes,edges};
  return {index:indexCatalog(buildCatalog(graph)),query:new GraphQuery(graph)};
}
const active=["calls","data","events","external"];

test("A32 · direction, structural shortcut, depth boundary and missing inputs stay distinct",()=>{
  const {index,query}=fixture();
  assert.equal(explorePath(index,"start","start",{maxDepth:0}).status,"same");
  assert.equal(explorePath(index,"missing","missing").status,"missing");
  assert.equal(explorePath(index,"start","isolated").status,"unreachable");
  assert.equal(explorePath(index,"start","a",{maxDepth:0}).status,"limit");
  assert.equal(explorePath(index,"start","b",{maxDepth:1}).status,"limit");
  assert.equal(explorePath(index,"b","start",{categories:["calls"],maxDepth:1}).status,"unreachable");
  assert.equal(explorePath(index,"start","goal").edges[0].type,"contains");
  assert.equal(explorePath(index,"start","goal",{categories:active}).status,"unreachable");
  const options={direction:"both",categories:active,maxDepth:null};
  const path=explorePath(index,"start","goal",options);
  assert.deepEqual(path.nodes.map(n=>n.id),["start","a","b","goal"]);
  assert.deepEqual(path.reversed,[false,false,true]);
  assert.deepEqual(path.edges.map(e=>e.id),["e0","e2","e4"]);
  assert.equal(path.edges[2].from,"goal");
  assert.deepEqual(query.explainPath("start","goal",options).reversed,path.reversed);
  assert.deepEqual(explorePath(index,"b","start",{direction:"incoming"}).reversed,[true,true]);
  assert.equal(explorePath(index,"start","goal",{categories:[]}).status,"unreachable");
});

test("A32 · trace keeps cycles, parallel relations, depth and edge limits and preserves port direction",()=>{
  const {index}=fixture();
  const short=traceRelations(index,"start",{categories:["calls"],maxDepth:1});
  assert.equal(short.limited,true);
  assert.equal(short.links.length,1);
  const all=traceRelations(index,"start",{maxDepth:null});
  assert.ok(all.links.some(l=>l.edge.type==="imports"));
  assert.ok(all.links.some(l=>l.edge.type==="calls"));
  const cycle=all.links.find(l=>l.edge.id==="e3");
  assert.deepEqual(traceBranch(all,cycle).nodes.map(n=>n.id),["start","a","b","a"]);
  assert.equal(new Set(all.links.map(l=>l.edge.id)).size,all.links.length);
  assert.ok(traceRelations(index,"start",{maxEdges:2}).truncated);
  assert.ok(traceRelations(index,"start",{maxNodes:2}).truncated);
  const ports=traceRelations(index,"port",{categories:["calls"]});
  assert.equal(ports.links[0].edge.from,"adapter");
  assert.deepEqual(traceBranch(ports,ports.links[0]).reversed,[true]);
  assert.equal(explorePath(index,"port","adapter").status,"unreachable");
});

test("A32 · a job must cross a shared queue through a compatible registration in either direction",()=>{
  const {index,query}=fixture();
  assert.equal(explorePath(index,"isolated","consumer").status,"unreachable");
  assert.equal(explorePath(index,"consumer","isolated",{direction:"incoming"}).status,"unreachable");
  const path=explorePath(index,"start","consumer");
  assert.deepEqual(path.nodes.map(n=>n.id),["start","a","b","queue","consumer"]);
  assert.deepEqual(query.findPath("start","consumer").nodes.map(n=>n.id),path.nodes.map(n=>n.id));
  const back=explorePath(index,"consumer","start",{direction:"incoming"});
  assert.deepEqual(back.nodes.map(n=>n.id),path.nodes.map(n=>n.id).reverse());
  const trace=traceRelations(index,"start",{maxDepth:null,categories:active});
  assert.deepEqual(traceBranch(trace,trace.links.find(l=>l.edge.id==="e8")).nodes.map(n=>n.id),path.nodes.map(n=>n.id));
});
