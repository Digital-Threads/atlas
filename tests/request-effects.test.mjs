import assert from "node:assert/strict";
import test from "node:test";
import { buildRequestIndex, requestEffects, requestFlow, tableBranches, tableRequests } from "../dist/index.js";
import { firstProject } from "./fixtures/first-project.mjs";

test("nested callbacks, shared paths, error handlers and cycles keep their own evidence",async()=>{
  const {graph}=await firstProject();
  const index=buildRequestIndex(graph);
  assert.equal(index.routes.length,3);
  assert.deepEqual(index.background.map(r=>r.trigger.type).sort(),["message_topic","scheduled_job"]);
  const table=graph.nodes.find(n=>n.type==="table" && n.label==="Product").id;
  const paths=tableBranches(index,table);
  assert.equal(paths.length,5);
  assert.equal(paths.filter(p=>p.route.trigger).length,2);
  assert.deepEqual(tableRequests(index,table).hits.map(h=>h.route.label),["POST /products/:id"]);
  for(const {route,handler,hit} of paths) {
    assert.equal(requestFlow(index,route.id,80,handler,hit.via,true).steps.at(-1).target,table);
  }
  for(const entry of [...index.routes,...index.background]) {
    const id=entry.handlers[0].target;
    const {effects}=requestEffects(index,id);
    assert.deepEqual(effects.map(hit=>hit.branch),entry.label.startsWith("POST") ? [undefined,"catch"] :
      entry.label==="stock.updated" ? [undefined] : ["callback"]);
    for(const hit of effects) {
      assert.equal(hit.conditional,!!hit.branch);
      assert.equal(hit.action.kind,"write");
      const {steps}=requestFlow(index,entry.id,80,id,hit.via,true);
      assert.equal(steps.length,hit.via.length+2);
      assert.deepEqual(steps.slice(2).map(s=>s.actionIndex),hit.via);
      assert.equal(steps.at(-1).label,"Product");
      assert.equal(steps.at(-1).evidence[0].owner,hit.owner);
      assert.equal(steps.at(-1).evidence[0].lines[0],hit.action.site.startLine);
      assert.equal(steps.at(-1).inferred,true);
      if(entry.trigger) assert.equal(steps[0].rule,entry.trigger.type);
      if(hit.branch) assert.ok(steps.some(s=>s.branch===hit.branch));
      assert.equal(requestFlow(index,entry.id,80,id,hit.via).status,"not_found");
      for(const bad of [[],[NaN],[-1],[0.25],[0],[...hit.via,0]]) {
        assert.equal(requestFlow(index,entry.id,80,id,bad,true).status,"not_found");
      }
    }
  }
});

test("a known implementation elsewhere does not fill in a missing binding",()=>{
  const call=(target,gap)=>({target,kind:"call",site:{context:[]},gap});
  const methods={
    root:{actions:[call("shared",{kind:"binding"}),call("missing")]},
    shared:{actions:[{...call("table"),kind:"read"}]},
  };
  assert.deepEqual(requestEffects({methods},"root"),{effects:[],unresolved:2});
  methods.root.actions.push(call("shared",{kind:"preview"}));
  const [hit]=requestEffects({methods},"root").effects;
  assert.deepEqual(hit.via,[2,0]);
});
