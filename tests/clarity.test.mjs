import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import test from "node:test";
import {buildRequestIndex,requestEffects,requestFlow,alternativeEffectPaths,requestTransactions,scanWorkspace,compareWorkspaceLinks} from "../dist/index.js";
import {scanSource} from "./fixtures/scan-source.mjs";
import {transactionProject} from "./fixtures/transaction-project.mjs";
import {combined} from "./fixtures/combined.mjs";
import {readCatalog,readFlow} from "./fixtures/offline.mjs";

test("module spreads, composed decorators, and called dynamic modules preserve evidence and uncertainty",async()=>{
  const {graph,outputPath}=await transactionProject();
  const catalog=await readCatalog(outputPath);
  const flow=await readFlow(outputPath);
  const controller="controller:AssetsController";
  assert.ok(catalog.edges.some(e=>e.from==="module:AssetsModule" && e.to===controller && e.type==="contains"));
  assert.deepEqual(catalog.edges.filter(e=>e.from==="module:ExtensionsModule" && e.conditional).map(e=>e.to),["controller:ExtraController"]);
  assert.ok(!graph.edges.some(e=>e.type==="contains" && e.to==="controller:ExtraController"));
  assert.ok(catalog.nodes.find(n=>n.id==="module:ExtensionsModule").moduleIssues.some(i=>i.name==="ExtraController" && i.reason==="conditional"));
  const handler=flow.routes.find(r=>r.label==="POST /assets/new").handlers[0];
  assert.deepEqual(handler.contract.lifecycle.map(f=>[f.kind,f.file,f.name]),[
    ["guard","src/policy.ts","OwnerGuard"],["status","src/policy.ts","202"],["return","src/main.ts","startTransaction()"]]);
  assert.equal(handler.contract.result,"Promise<Receipt>");
  assert.equal(handler.contract.declared,true);
  const grpc=flow.background.find(e=>e.trigger.type==="grpc");
  assert.equal(grpc.label,"Assets.Add");
  assert.equal(catalog.nodes.find(n=>n.id===grpc.id).grpc.rpc,"Add");
  for(const r of flow.background) {
    const {steps}=requestFlow(flow,r.id);
    assert.equal(steps.at(-1).kind,"write");
    assert.equal(new Set(steps.map(s=>s.id)).size,steps.length);
    assert.deepEqual(steps[1].contract.lifecycle.map(f=>f.kind),r===grpc?["throw","return"]:["return"]);
  }
});

test("transaction evidence follows the callback parameter through casts, alternatives avoid a cycle and end at exactly the same write",async()=>{
  const {graph}=await transactionProject();
  const index=buildRequestIndex(graph);
  for(const route of index.routes.filter(r=>r.label.startsWith("POST"))) {
    const handler=route.handlers[0].target;
    const {effects}=requestEffects(index,handler);
    const via=effects[0].via;
    const path=p=>requestFlow(index,route.id,80,handler,p,true).steps;
    const steps=path(via);
    const [fact]=requestTransactions(index,steps);
    assert.equal(fact.scope.kind,"callback");
    assert.equal(steps.at(-1).kind,"write");
    const others=[...alternativeEffectPaths(index,handler,via)];
    if(route.label.endsWith("other")) {
      assert.ok(!fact.wrapper,"a different argument cannot establish transaction identity");
      assert.deepEqual(others,[]);
      continue;
    }
    assert.equal(fact.wrapper,"method:Db.startTransaction");
    assert.deepEqual(fact.boundary.exits.map(e=>[e.kind,e.line,e.caught]),[["commit",17,false],["rollback",20,true]]);
    assert.deepEqual(fact.scope.exits.map(e=>e.kind),["throw","return","return","return"]);
    assert.equal(others.length,1);
    assert.notDeepEqual(others[0],via);
    assert.deepEqual(path(others[0]).at(-1).evidence,steps.at(-1).evidence);
    assert.deepEqual([...alternativeEffectPaths(index,handler,others[0])],[via]);
    assert.deepEqual([...alternativeEffectPaths(index,handler,[-1])],[]);
  }
});

test("HTTP and RPC candidates are hints until bound, changes compare by call edge and CLI reads local reports",async()=>{
  const {manifest,workspace,dir}=await combined();
  await writeFile(workspace,JSON.stringify({...manifest,bindings:[]}));
  const before=await scanWorkspace({workspace,outputPath:resolve(dir,"before")});
  await writeFile(workspace,JSON.stringify(manifest));
  const after=await scanWorkspace({workspace,outputPath:resolve(dir,"after")});
  const a=before.graph.workspace,b=after.graph.workspace;
  const rpcs=buildRequestIndex(after.graph).background.filter(r=>r.trigger.type==="grpc");
  assert.equal(rpcs.length,2);
  for(const r of rpcs) {
    const ret=r.handlers[0].contract.lifecycle.find(f=>f.kind==="return");
    assert.equal(ret.file,r.project+"/src/main.ts");
  }
  const hints=a.links.filter(l=>l.review?.possibleEntries.length);
  for(const protocol of ["grpc","http"]) {
    const link=hints.find(l=>l.protocol===protocol);
    assert.ok(link,protocol);
    assert.equal(link.status,"unresolved");
    assert.ok(!link.handler);
    assert.ok(!before.graph.edges.some(e=>e.from===link.caller && e.type==="calls" && link.review.possibleEntries.includes(e.to)));
  }
  const diff=compareWorkspaceLinks(a,b);
  assert.ok(diff.changes.some(d=>d.from?.reason==="missing_binding" && d.to?.status==="linked"));
  assert.equal(compareWorkspaceLinks(b,b).changes.length,0);
  const raw=execFileSync(process.execPath,["dist/cli/index.js","workspace","compare",before.outputPath,after.outputPath,"--json"],{encoding:"utf8"});
  assert.deepEqual(JSON.parse(raw),JSON.parse(JSON.stringify(diff)));
  assert.doesNotMatch(raw,/sourcePreview|sourceLocation|process\.env/);
});

test("manual HTTP replies keep the last response call without exposing values or unrelated callbacks",async()=>{
  const {graph}=await scanSource({"src/orders.ts":`
    import {Controller,Get,Response as Reply} from "@nestjs/common";
    @Controller("orders") class OrdersController {
      @Get() get(@Reply() res:Response) {
        service.status(500);
        setTimeout(()=>res.end(),10);
        if (valid) res.status(201).json({key:"private-body"});
        else res.sendStatus(404);
      }
    }`});
  const lifecycle=buildRequestIndex(graph).routes[0].handlers[0].contract.lifecycle;
  const calls=lifecycle.filter(f=>f.scope==="handler");
  assert.deepEqual(calls.map(f=>f.name).sort(),["res.json()","res.sendStatus(404)","res.status(201)"]);
  assert.ok(calls.every(f=>f.conditional));
  assert.doesNotMatch(JSON.stringify(lifecycle),/private-body|service.status|res.end/);
});
