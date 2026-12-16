import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { buildRequestIndex,mergeRuntimeEvidence,readRuntimeEvents,requestFlow,scanWorkspace } from "../dist/index.js";
import { combined } from "./fixtures/combined.mjs";
import { tracedProject } from "./fixtures/traced-project.mjs";
import { readFlow } from "./fixtures/offline.mjs";

const route="route:POST:/checkout";
const counts=index=>requestFlow(index,route).steps.slice(1).map(s=>s.pathObservations);
test("CL19 · only executed branches acquire a connected path, raw IDs stay local to the trace",async()=>{
  const {graph,merged,results,outputPath}=await tracedProject();
  assert.deepEqual(results,["saved","saved"]);
  assert.deepEqual(counts(buildRequestIndex(graph)),[undefined,undefined,undefined,undefined]);
  const index=await readFlow(outputPath);
  assert.deepEqual(counts(index),[2,undefined,2,2]);
  const events=await readRuntimeEvents(resolve(outputPath,"runtime.jsonl"));
  assert.equal(events.length,6);
  for(const id of [events[0].span.traceId,events[0].span.id]){
    assert.ok(!JSON.stringify(index).includes(id));
    assert.ok(!(await readFile(resolve(outputPath,"graph.json"),"utf8")).includes(id));
  }
  const other=await tracedProject([false,true]);
  assert.deepEqual(other.results,["unavailable","saved"]);
  assert.deepEqual(counts(await readFlow(other.outputPath)),[2,1,1,1]);
  assert.equal(merged.metadata.runtimeEvents,6);
  assert.deepEqual(counts(buildRequestIndex(mergeRuntimeEvidence(graph,events.reverse()))),[2,undefined,2,2]);
});

test("CL19 · disconnected spans never prove a path, even if each call was observed",async()=>{
  const {graph,outputPath}=await tracedProject([true]);
  const [entry,call,end]=await readRuntimeEvents(resolve(outputPath,"runtime.jsonl"));
  const run=events=>buildRequestIndex(mergeRuntimeEvidence(graph,events));
  for(const batch of [
    [entry,{...call,span:{...call.span,traceId:"other"}},end],
    [entry,{...call,span:{...call.span,parentId:"missing"}},end],
    [entry,{...call,span:{...call.span,parentId:end.span.id}},end],
    [entry,{...call,span:undefined},end],
  ]) {
    const index=run(batch);
    assert.deepEqual(counts(index),[1,undefined,undefined,undefined]);
    assert.equal(requestFlow(index,route).steps.at(-1).observations,1);
  }
  assert.deepEqual(counts(run([entry,call,{...end,span:{...end.span,parentId:entry.span.id}}])),
    [1,undefined,1,undefined]);
  assert.throws(()=>run([entry,entry]),/Duplicate runtime span/);
  assert.throws(()=>run([{...call,count:4}]),/Invalid runtime/);
  assert.throws(()=>run([{...entry,span:{...entry.span,snapshot:"other"}}]),/snapshot/);
});

test("CL19 · workspace path needs a unique site and snapshot-bound span parents",async()=>{
  const {workspace}=await combined();
  const {graph}=await scanWorkspace({workspace});
  const link=graph.workspace.links.find(l=>l.protocol==="grpc");
  const routeId="gateway::route:GET:/pages";
  const snapshot=graph.workspace.revision;
  const common={workspaceRevision:snapshot};
  const events=[
    {...common,type:"handles",from:routeId,to:link.caller,span:{snapshot,traceId:"test",id:"start"}},
    {...common,type:"calls",from:link.caller,to:link.handler,span:{snapshot,traceId:"test",id:"rpc",parentId:"start"}},
  ];
  const run=()=>requestFlow(buildRequestIndex(mergeRuntimeEvidence(graph,events)),routeId);
  assert.equal(run().steps.at(-1).pathObservations,1);
  const sites=graph.edges.find(e=>e.type==="calls"&&e.metadata?.workspaceLink?.id===link.id).metadata.callSites;
  sites.push({...sites[0],startLine:200,offset:1200});
  assert.ok(run().steps.filter(s=>s.remote).every(s=>!s.pathObservations && !s.observations));
  assert.throws(()=>mergeRuntimeEvidence(graph,[events[0],{...events[1],workspaceRevision:undefined}]),/workspace revision/);
});

test("CL19 · a second CLI import replaces the previous branch and refreshes the offline viewer",async()=>{
  const {outputPath,graph}=await tracedProject([true,false]);
  const input=resolve(outputPath,"runtime.jsonl");
  const raw=(await readFile(input,"utf8")).trim().split("\n");
  const cli=resolve("dist/cli/index.js");
  for (const [batch,expected] of [[raw.slice(0,3),[1,undefined,1,1]],[raw.slice(3),[1,1,undefined,undefined]]]) {
    await writeFile(input,batch.join("\n"));
    execFileSync(process.execPath,[cli,"merge-runtime","-i",".atlas/runtime.jsonl","-o",".atlas"],{cwd:graph.project.root});
    assert.deepEqual(counts(await readFlow(outputPath)),expected);
  }
});
