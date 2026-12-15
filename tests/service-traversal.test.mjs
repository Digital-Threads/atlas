import assert from "node:assert/strict";
import test from "node:test";
import { buildCatalog, getImpact, GraphQuery, indexCatalog, scanWorkspace } from "../dist/index.js";
import { messaging } from "./fixtures/channels.mjs";

test("MS04 · HTTP, RPC and a message retain their evidence when traversed backwards",async()=>{
  const {workspace}=await messaging();
  const {graph}=await scanWorkspace({workspace});
  const query=new GraphQuery(graph);
  const catalog=indexCatalog(buildCatalog(graph));
  const options={categories:["calls","events"]};
  for (const [protocol,start,handler,relations] of [
    ["http","gateway::route:GET:/pages/cms","cms::method:PageController.content",["handles","calls"]],
    ["grpc","gateway::route:GET:/pages","catalog::method:PageController.list",["handles","calls"]],
    ["kafka","cms::route:POST:/pages/publish","events::method:MailConsumer.send",["handles","publishes_to","delivers_to"]],
  ]) {
    const link=graph.workspace.links.find(l=>l.protocol===protocol && l.handler===handler);
    assert.equal(link.status,"linked");
    const forward=query.explainPath(start,handler,{...options,direction:"outgoing"});
    const reverse=query.explainPath(handler,start,{...options,direction:"incoming"});
    assert.equal(forward.status,"found");
    assert.equal(reverse.status,"found");
    assert.deepEqual(forward.edges.map(e=>e.type),relations);
    assert.deepEqual(reverse.edges.map(e=>e.id),forward.edges.map(e=>e.id).reverse());
    assert.ok(reverse.reversed.every(Boolean));
    assert.ok(forward.nodes.some(n=>n.id===link.caller));
    const affected=getImpact(catalog,handler);
    assert.ok(affected.paths.some(p=>p.source.id===start),protocol);
    assert.ok(!affected.paths.some(p=>p.source.id.startsWith("archive::")));
    const wrong=query.explainPath(start,"archive::method:PageController.list",{...options,direction:"outgoing"});
    assert.equal(wrong.status,"unreachable");
  }
});
