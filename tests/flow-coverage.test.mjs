import assert from "node:assert/strict";
import test from "node:test";
import { buildRequestIndex, requestFlow } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";

const sample= `
@Injectable() class OrdersService {
  list(){return ["order"]}
  count(){return this.list().length}
  remove(){throw Error()}
}
@Controller("orders")
class OrdersController {
  constructor(private readonly orders:OrdersService){}
  @Get("direct") direct(){return this.orders.count()}
  @Get("alias") alias(){const svc=this.orders; return svc.count()}
  @Get("destructure") destructure(){const {orders:svc}=this; return svc.count()}
  @Get("index") index(){return this.orders["count"]()}
  @Get("optional") optional(){return this.orders?.count()}
  @Get("bound") bound(){const invoke=this.orders.count.bind(this.orders);return invoke()}
  @Get("call") call(){return this.orders.count.call(this.orders)}
  @Get("local") local(){const f=()=>this.orders.count();return f()}
  @Get("parallel") parallel(){return Promise.all([this.orders.count(),this.orders.list()])}
  @Get("never") never(){const f=()=>this.orders.remove();return this.orders.count()}
  @Get("early") early(){return this.orders.count();this.orders.remove()}
  @Get("branch") branch(){if(false){this.orders.remove()}return this.orders.count()}
  @Get("choice") choice(x:boolean){return x ? this.orders.count() : this.orders.remove()}
  @Get("constant") constant(){if(true) return this.orders.count();this.orders.remove()}
  @Get("key") key(k:string){return this.orders[k]()}
  @Get("unbound") unbound(){ const fn=this.orders.count;return fn() }
  @Get("extracted") extracted(){const {count}=this.orders;return count()}
  @Get("simple") simple(){return 42}
  @Get("shadow") shadow(){const svc=this.orders;{const svc={count:()=>0};return svc.count()}}
  @Get("change") change(other:any){let svc=this.orders;svc=other;return svc.count()}
  @Get("other") other(){const f=this.orders.count.bind(this.orders);return 1}
  @Get("mismatch") mismatch(x:any){return this.orders.count.call(x)}
  @Get("repeated") repeated(){const f=()=>this.orders.count();f();return f()}
  @Get("optionalMethod") optionalMethod(){return this.orders.count?.()}
  @Get("branchLocal") branchLocal(x:boolean){const f=()=>this.orders.count();if(x) return f();return 1}
  @Get("bare") bare(){const {orders}=this;return orders.count()}
  @Get("scope") scope(){const svc=this.orders;return [1].map(svc=>svc.count())}
}
@Module({controllers:[OrdersController],providers:[OrdersService]}) class AppModule{}
`;

test("service references preserve potential targets, conditions and reachable paths",async t=>{
  const {graph}=await scanSource({"src/controller.ts":sample});
  const index=buildRequestIndex(graph);
  const flow=k=>requestFlow(index,"route:GET:/orders/"+k);
  for(const k of ["direct","alias","destructure","bare","index","optional","optionalMethod","bound","call","local","never","early","branch","constant","branchLocal","parallel","repeated","choice"]) {
    await t.test(k,()=>{
      const path=flow(k);
      const expect=["OrdersService.count","OrdersService.list"];
      const extra=k==="repeated"?expect:k==="parallel"?[expect[1]]:k==="choice"?["OrdersService.remove"]:[];
      assert.deepEqual(path.steps.slice(2).map(s=>s.label),expect.concat(extra));
      if(k.startsWith("optional")){
        assert.equal(path.steps[2].guards[0].kind,"present");
        assert.equal(path.status,"partial");
      }
      if(k==="branchLocal")assert.equal(path.steps[2].guards[0].kind,"then");
      if(["alias","local","index","direct","call","bound"].includes(k))assert.equal(path.status,"complete");
    });
  }
  for(const k of ["shadow","change","key","unbound","extracted","simple","other","mismatch","scope"])await t.test(k,()=>{
    const path=flow(k);
    assert.equal(path.steps.length,2);
    if(["change","key","mismatch","unbound","extracted"].includes(k)){
      assert.equal(path.status,"partial");
      assert.ok(path.warnings.includes("unresolved_call"));
      const [gap]=path.steps[1].unresolvedCalls;
      assert.ok(gap.line>0 && gap.expression);
    }
    if(k==="simple"||k==="other")assert.equal(path.status,"complete");
  });
});
