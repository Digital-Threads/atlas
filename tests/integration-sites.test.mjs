import test from "node:test";
import assert from "node:assert/strict";
import {scanSource} from "./fixtures/scan-source.mjs";
import {integrationSites} from "./fixtures/integration-sites.mjs";
import {buildRequestIndex,requestFlow} from "../dist/index.js";

test("SDK and message contract evidence keeps source coordinates and does not invent a delivery",async()=>{
  const {graph}=await scanSource(integrationSites);
  const index=buildRequestIndex(graph);
  const sites=index.methods["method:ShipController.submit"].integrations;
  assert.deepEqual(sites.map(s=>[s.kind,s.module,s.symbol,s.version]),[
    ["client","ship-sdk","ShipClient","3.1.0"],
    ["send","@store/events/v2/orders","orderContract","^2.4.0"],
    ["send","@store/events/v1/orders","orderContract","^2.4.0"],
  ]);
  assert.equal(sites[0].created,5);
  assert.equal(sites[0].operation,"ship");
  assert.doesNotMatch(JSON.stringify(sites),/credential/);
  const handlers=index.background.filter(r=>r.trigger.type==="contract");
  assert.equal(handlers.length,1);
  assert.equal(handlers[0].label,"orderContract");
  const receiver=requestFlow(index,handlers[0].id);
  assert.equal(receiver.steps[0].evidence[0].lines[0],4);
  assert.equal(receiver.steps.at(-1).label,"Worker.persist");
  assert.equal(graph.edges.some(e=>e.type==="delivers_to"),false);
  assert.equal(requestFlow(index,index.routes[0].id).steps.some(s=>s.label==="Worker.handle"),false);
});

test("Reassigned clients, local symbols and shadowed producer arguments are not package evidence",async()=>{
  const {graph}=await scanSource({
    "src/control.ts":'import {StoreClient} from "client";import {testContract} from "events";@Controller("orders") class Controller {private client=new StoreClient(); reset(){this.client=other} @Get() read(testContract){this.client.list();this.bus.sendAwaitable(testContract,{});this.send(testContract)} send(value){return this.bus.sendAwaitable(other,{})}}',
  });
  const index=buildRequestIndex(graph);
  assert.equal(index.methods["method:Controller.read"].integrations,undefined);
});
