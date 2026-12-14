import assert from "node:assert/strict";
import test from "node:test";
import { buildRequestIndex, requestChoices, requestFlow } from "../dist/index.js";
import { branching, controls } from "./fixtures/branching.mjs";
import { scanSource } from "./fixtures/scan-source.mjs";

test("R01 · early exits, mutually exclusive branches, loops, caught failures and parallel joins remain distinct",async()=>{
  const {graph} = await scanSource(branching);
  const index = buildRequestIndex(graph);
  const flow = name=>requestFlow(index,"route:GET:/work/"+name);
  for (const [name,expected,excluded] of controls) {
    const lines = flow(name).steps.slice(2).map(s=>s.evidence[0].lines[0]);
    assert.deepEqual(lines,expected,name);
    for (const line of excluded) assert.ok(!lines.includes(line));
  }
  const [, ,verify,save,retry,refresh,finish] = flow("submit").steps;
  assert.equal(verify.order,"source");
  assert.equal(save.order,"unknown");
  assert.deepEqual(save.guards,[{kind:"continue",line:13}]);
  assert.equal(save.condition,"WorkerService.verify");
  assert.deepEqual(requestChoices(flow("submit").steps,4),[{index:4,kind:"then"},{index:5,kind:"else"}]);
  assert.deepEqual(requestChoices(flow("submit").steps,3),[]);
  assert.equal(retry.guards.at(-1).kind,"then");
  assert.equal(refresh.guards.at(-1).kind,"else");
  assert.equal(finish.condition,"WorkerService.save");
  assert.ok(!finish.guards.some(g=>g.line===15));
  assert.deepEqual(flow("failure").steps.at(-1).guards,[{kind:"continue",line:35}]);
  assert.equal(flow("loop").steps[2].guards[0].kind,"loop");
  const parallel=flow("parallel").steps;
  assert.equal(parallel[2].order,"parallel");
  assert.equal(parallel[3].order,"parallel");
  assert.deepEqual(parallel[4].guards,[{kind:"join",line:25}]);
  assert.equal(flow("caught").steps.at(-1).condition,undefined);
  assert.ok(flow("caught").warnings.includes("separate_branch"));
});

test("choice groups use syntax offsets within the same caller, even on one line",async()=>{
  const sameLine=branching["src/main.ts"].replace("  @Get(\"submit\")",`  @Get("same")
  async same(flag:boolean) {
    if(flag) this.worker.save(); else this.worker.retry(); if(!flag) this.worker.verify(); else this.worker.refresh();
    await Promise.all([this.worker.save(), this.worker.refresh()]); await Promise.all([this.worker.retry(), this.worker.verify()]);
  }
  @Get("submit")`);
  const {graph}=await scanSource({"src/main.ts":sameLine});
  const {steps}=requestFlow(buildRequestIndex(graph),"route:GET:/work/same");
  for(const index of [2,4,6,8]) {
    assert.deepEqual(requestChoices(steps,index+1).map(c=>c.index),[index,index+1]);
  }
  assert.deepEqual(requestChoices(steps,6).map(c=>c.kind),["parallel","parallel"]);
});
