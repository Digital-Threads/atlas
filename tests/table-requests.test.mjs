import assert from "node:assert/strict";
import test from "node:test";
import { buildRequestIndex, requestFlow, tableRequests } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";

test("UX07 · each inferred read and write opens its own line and a callback cannot become a direct request",async()=>{
  const {graph}=await scanSource({"src/main.ts":`@Entity("items") class Item {}
@Controller("catalog") class CatalogController {
  constructor(@InjectRepository(Item) private readonly repo:Repository<Item>) {}
  @Get() load() {
    this.repo.findOne({});
    this.repo.findOne({});
    return this.repo.save({});
  }
  @Get("later") later() { return queue(() => this.repo.findOne({})); }
}`});
  const index=buildRequestIndex(graph);
  const id=graph.nodes.find(n=>n.type==="table" && n.label==="items").id;
  const {hits}=tableRequests(index,id);
  assert.deepEqual(hits.map(h=>[h.kind,h.line]),[["read",5],["read",6],["write",7]]);
  assert.equal(new Set(hits.map(h=>h.route.id)).size,1);
  for (const hit of hits) {
    const step=requestFlow(index,hit.route.id).steps[hit.step];
    assert.ok(hit.inferred);
    assert.equal(step.target,id);
    assert.equal(hit.line,step.evidence[0].lines[0]);
    assert.equal(hit.file,"src/main.ts");
  }
  assert.equal(tableRequests(index,id,3).truncated,1);
});

test("UX07 · qualified table IDs, shared handlers, cycles and expansion past step 320",()=>{
  const action=(target,kind="call")=>({target,kind,edgeIds:["e"],site:{
    file:"src/main.ts",startLine:1,endLine:1,offset:0,context:[],awaited:false}});
  const method=(...actions)=>({file:"src/main.ts",line:1,code:"",actions});
  const index={methods:{
    a:method(action("other"),action("a"),action("a::table:settings","write")),
    other:method(action("b::table:settings","read")),
    b:method(...Array.from({length:321},()=>action("config","config")),action("b::table:settings","write")),
  },routes:[
    {id:"api",label:"GET /",handlers:[action("a")]},
    {id:"worker",label:"GET /",handlers:[action("b")]},
    {id:"unclear",label:"GET /",handlers:[action("a"),action("b")]},
  ]};
  const short=tableRequests(index,"b::table:settings");
  assert.equal(short.ambiguous,1);
  assert.equal(short.truncated,1);
  assert.deepEqual(short.hits.map(h=>[h.route.id,h.kind]),[["api","read"]]);
  const all=tableRequests(index,"b::table:settings",640);
  assert.deepEqual(all.hits.map(h=>[h.route.id,h.step]),[["api",3],["worker",323]]);
  assert.equal(all.truncated,0);
  assert.deepEqual(tableRequests(index,"a::table:settings").hits.map(h=>h.route.id),["api"]);
  assert.deepEqual(tableRequests(index,"table:settings").hits,[]);
});

test("a selected transaction callback retains the caller chain and exposes only its own possible write", async()=>{
  const {graph}=await scanSource({"src/main.ts":`@Entity("invoices") class Invoice {}
@Injectable() class Store {
  constructor(@InjectRepository(Invoice) private readonly repo:Repository<Invoice>) {}
  create() { return this.repo.save({}); }
  rollback() { return this.repo.delete({}); }
}
@Controller("invoices") class InvoicesController {
  constructor(private readonly store:Store) {}
  @Post() issue() { return this.persist(); }
  persist() {
    try { return transaction(() => this.store.create()); }
    catch { return this.store.rollback(); }
  }
}`});
  const index=buildRequestIndex(graph);
  const [route]=index.routes;
  const main=requestFlow(index,route.id);
  assert.ok(!main.steps.some(s=>s.kind==="write"));
  const parent=main.steps.find(s=>s.label==="InvoicesController.persist");
  const action=index.methods[parent.target].actions.findIndex(a=>a.label==="Store.create");
  const branch=requestFlow(index,route.id,80,undefined,[parent.actionIndex,action]);
  assert.deepEqual(branch.steps.map(s=>s.label),["POST /invoices","InvoicesController.issue",
    "InvoicesController.persist","Store.create","invoices"]);
  assert.equal(branch.steps[3].branch,"callback");
  assert.equal(branch.steps[4].parent,3);
  assert.equal(branch.steps[4].kind,"write");
  assert.ok(branch.steps[4].inferred);
  assert.deepEqual(branch.steps[4].evidence[0].lines,[4,4]);
  assert.deepEqual(tableRequests(index,branch.steps[4].target).hits,[]);
});
