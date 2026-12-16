import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {attachNestRuntime,mergeRuntimeTrace,readRuntimeEvents,requestFlow} from "../dist/index.js";
import {readFlow} from "./fixtures/offline.mjs";
import {scanSource} from "./fixtures/scan-source.mjs";

class Inventory {
  async read(value){return value;}
}
class StockController {
  constructor(stock){this.stock=stock;}
  async check(cache) {
    await new Promise(done=>setTimeout(done,cache?3:1));
    if (cache) return "cached";
    return this.stock.read("private result");
  }
}

export async function recordedStock() {
  const generated=StockController.toString().replace("constructor(stock)","constructor(private stock:Inventory)")
    .replace("async check(","@Get() async check(");
  const {graph,outputPath}=await scanSource({"src/stock.ts":`
    import { Controller, Get, Injectable, Module } from "@nestjs/common";
    @Injectable() ${Inventory.toString()}
    @Controller("stock") ${generated}
    @Module({controllers:[StockController],providers:[Inventory]}) class StockModule {}
  `});
  const service=new Inventory();
  const controller=new StockController(service);
  const original=controller.check;
  let interceptor;
  const app={useGlobalInterceptors(value){ interceptor=value; }};
  const options={instances:[controller,service],output:outputPath,context:"test"};
  await assert.rejects(attachNestRuntime(app,{...options,instances:[service]}),/No matching HTTP handler/);
  assert.equal(interceptor,undefined);
  assert.equal(Object.hasOwn(service,"read"),false);
  const trace=await attachNestRuntime(app,options);
  const request=(cache,path="/stock",method="GET",run=true)=>interceptor.intercept({
    getType:()=>"http",getHandler:()=>controller.check,
    switchToHttp:()=>({getRequest:()=>({method,route:{path},url:"/secret",headers:{authorization:"private"}})}),
  },{handle:()=>run ? controller.check(cache) : "rejected"});
  try {
    await assert.rejects(attachNestRuntime(app,options),/Already traced/);
    assert.equal(request(false,"/stock","GET",false),"rejected");
    assert.equal(await request(false,"/other"),"private result");
    assert.equal(await request(false,"/stock","POST"),"private result");
    assert.deepEqual(await Promise.all([request(true),request(false)]),["cached","private result"]);
  } finally { await trace.close(); }
  assert.equal(controller.check,original);
  assert.equal(Object.hasOwn(controller,"check"),false);
  assert.equal(Object.hasOwn(service,"read"),false);
  await mergeRuntimeTrace(graph.project.root,outputPath);
  return outputPath;
}

test("Nest test adapter observes actual method entry and isolates overlapping requests, skipped calls and nonmatching routes",async()=>{
  const output=await recordedStock();
  const path=resolve(output,"runtime.jsonl");
  assert.doesNotMatch(await readFile(path,"utf8"),/private|secret|authorization|cached/);
  const events=await readRuntimeEvents(path);
  assert.equal(events.length,3);
  assert.equal(new Set(events.map(e=>e.span.traceId)).size,2);
  const index=await readFlow(output);
  const flow=requestFlow(index,index.routes[0].id);
  assert.deepEqual(flow.steps.slice(1).map(s=>s.pathObservations),[2,1]);
  assert.equal(index.runtimePaths.find(s=>s.parent===-1).test,true);
});
