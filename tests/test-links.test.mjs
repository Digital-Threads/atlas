import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {buildCatalog, indexCatalog, getImpact, impactMarkdown} from "../dist/index.js";
import {scanSource} from "./fixtures/scan-source.mjs";

test("A42 · imports resolve to the declared class, calls use receiver identity, execution stays unverified",async()=>{
  const {graph,outputPath}=await scanSource({
    "src/local.ts":"@Injectable() export class BudgetService { read(){} delete(){} }",
    "src/wrong.spec.ts":'import {BudgetService} from "another-package"; new BudgetService().read()',
    "src/only.spec.ts":'import {BudgetService} from "./local";',
    "src/typed.spec.ts":'import type {BudgetService} from "./local";\nlet subject: BudgetService;\nsubject.delete();',
    "src/barrel.ts":'export {BudgetService as Cost} from "./local";',
    "src/right.spec.ts":`import {Cost as ClassUnderTest} from "./barrel";
const subject = new ClassUnderTest();
it("reads", () => subject.read());
function other(subject:{delete():void}) { subject.delete(); }
it("reads once more", () => new ClassUnderTest().read());`,
    "src/a.ts":'@Injectable() export class TwinService { read(){} }',
    "src/b.ts":'@Injectable() export class TwinService { read(){} }',
    "src/twin.spec.ts":'import {TwinService} from "./b"; new TwinService().read();',
  });
  const links=graph.edges.filter(e=>e.type==="tests");
  assert.ok(!links.some(e=>e.from.includes("wrong.spec")));
  assert.ok(!links.some(e=>e.to.includes("TwinService") && e.to.endsWith("a.ts")));
  assert.ok(links.some(e=>e.to==="method:TwinService.read@src/b.ts"));
  const idx=indexCatalog(buildCatalog(graph));
  const result=getImpact(idx,"method:BudgetService.read");
  const right=result.tests.find(t=>t.file==="src/right.spec.ts");
  assert.equal(right.execution,"unverified");
  assert.deepEqual(right.evidence.map(e=>[e.basis,e.line]).sort(),[["call",3],["call",5],["declaration",2],["import",1]]);
  assert.equal(result.tests.find(t=>t.file==="src/only.spec.ts").evidence[0].basis,"import");
  const del=getImpact(idx,"method:BudgetService.delete");
  assert.deepEqual(del.tests.filter(t=>t.evidence.some(s=>s.basis==="call")).map(t=>t.file),["src/typed.spec.ts"]);
  const report=await readFile(resolve(outputPath,"report.md"),"utf8");
  assert.match(report,/call.*L3.*method:BudgetService.read/);
  assert.match(impactMarkdown(result),/call.*L5.*method:BudgetService.read/);
  assert.match(impactMarkdown(result),/unverified/);
  assert.ok(!impactMarkdown(result).includes("method:BudgetService.delete"));
  const none=getImpact(idx,"method:TwinService.read@src/a.ts");
  assert.equal(none.tests.length,0);
  assert.ok(none.checks.length);
});

test("an overflowing type lookup omits only that call and does not infer a target from its spelling",async t=>{
  const {Identifier}=await import("ts-morph");
  const original=Identifier.prototype.getSymbol;
  let lookups=0;
  t.mock.method(Identifier.prototype,"getSymbol",function(...args){
    if(this.getSourceFile().getBaseName()==="deep.spec.ts"){
      if(this.getText()==="assertValue")throw new Error("Unrelated assertion should not be resolved");
      if(this.getText()==="save" && this.getStartLineNumber()===3){
        lookups++;
        throw new RangeError("Maximum call stack size exceeded");
      }
    }
    return original.apply(this,args);
  });
  const {graph}=await scanSource({
    "src/store.ts":"@Injectable() export class StoreService { read(){} save(){} }",
    "src/deep.spec.ts":'import {StoreService} from "./store";\nconst svc = new StoreService();\nsvc.save();\nexpect(svc).assertValue();\nsvc.read();'
  });
  assert.equal(lookups,1);
  const testNode=graph.nodes.find(n=>n.type==="test");
  assert.deepEqual(testNode.metadata.unresolvedTestLines,[3]);
  const calls=graph.edges.filter(e=>e.from===testNode.id && e.type==="tests" && e.to.startsWith("method:"));
  assert.deepEqual(calls.map(e=>e.to),["method:StoreService.read"]);
});
