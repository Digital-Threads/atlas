import assert from "node:assert/strict";
import test from "node:test";
import { buildRequestIndex,requestFlow } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";
import { methodFiles } from "./fixtures/methods.mjs";

const paths=graph=>{
  const ix=buildRequestIndex(graph);
  return suffix=>requestFlow(ix,"route:GET:/demo/"+suffix);
};

test("AN01 · explicit aliases, inherited methods and class tokens recover only the scoped implementation",async()=>{
  const {graph}=await scanSource(methodFiles);
  const flow=paths(graph);
  assert.deepEqual(flow("one").steps.slice(2).map(s=>s.label),["Reader.read","Reader.load"]);
  assert.equal(flow("one").status,"complete");
  assert.equal(flow("base").steps[2].label,"Base.search");
  const provider=flow("port").steps[2];
  assert.equal(provider.label,"LocalAdapter.lookup");
  assert.deepEqual(provider.binding,{token:"ReadToken",implementation:"Local",strategy:"useClass",file:"src/app.module.ts",startLine:6});
  const index=buildRequestIndex(graph);
  for (const [id,kind] of [["contract","interface"],["external","external"],["missing","unresolved"]]) {
    assert.equal(flow(id).status,"partial");
    const call=flow(id).steps[2];
    assert.equal(call.gap.kind,kind);
    assert.equal(index.methods[call.target],undefined);
    assert.equal(call.evidence[0].file,"src/api.ts");
  }
  assert.equal(flow("external").steps[2].gap.package,"account-sdk");
  assert.equal(flow("contract").steps[2].gap.file,"src/contract.ts");
  assert.doesNotMatch(JSON.stringify(index.methods),/wrong/);
  const node=graph.nodes.find(n=>n.id==="method:Reader.read");
  delete node.metadata.sourcePreview;
  const partial=paths(graph)("one");
  assert.equal(partial.steps[2].gap.kind,"preview");
  assert.equal(partial.steps[3].label,"Reader.load");
  assert.equal(partial.status,"partial");
});

test("AN01 · conflicting providers, a missing binding and a same-named port in another file do not redirect a call",async()=>{
  const moduleSource=methodFiles["src/app.module.ts"];
  for (const [source,kind] of [
    [moduleSource.replace("providers:[","providers:[{provide:ReadToken,useClass:Other}, "),"ambiguous"],
    [moduleSource.replace('from "./port"','from "./foreign"'),"abstract"],
    [moduleSource.replace('useClass:Local','useFactory:()=>flag ? new Local() : null'),"binding"],
    [moduleSource.replace("controllers:[DemoController]","controllers:[]"),"abstract"],
  ]) {
    const {graph}=await scanSource({...methodFiles,"src/app.module.ts":source,
      "src/foreign.ts":"export abstract class Port { abstract lookup():string }"});
    const step=paths(graph)("port").steps[2];
    assert.equal(step.gap?.kind,kind);
    assert.equal(step.binding,undefined);
    assert.notEqual(step.label,"LocalAdapter.lookup");
  }
});

test("AN01 · inferred operations on injected Sequelize and TypeORM models retain their own table and source line",async()=>{
  const {graph}=await scanSource({"src/main.ts":`@Entity("invoices") class Invoice {}
@Table({tableName:"charges"}) class Charge {}
@Controller("demo") class DemoController {
  constructor(@InjectRepository(Invoice) private readonly repo:Repository<Invoice>,
    @InjectModel(Charge) private readonly model:typeof Charge){}
  @Get("ops") ops(){
    this.repo.findOne({});
    this.model.count();
    this.model.create({});
    this.repo.save({});
    this.model.findOne({});
  }
}`});
  const flow=paths(graph)("ops");
  assert.equal(flow.status,"complete");
  assert.deepEqual(flow.steps.slice(2).map(s=>[s.kind,s.label,s.rule,s.evidence[0].lines[0]]),[
    ["read","invoices","typeorm",7],["read","charges","sequelize",8],["write","charges","sequelize",9],
    ["write","invoices","typeorm",10],["read","charges","sequelize",11],
  ]);
  assert.ok(flow.steps.slice(2).every(s=>s.inferred && s.edgeIds.length===2 && s.evidence[1].kind==="inferred"));
});

test("AN01 · factory evidence requires a unique constructed class, not a return type or variable name",async()=>{
  const moduleSource=methodFiles["src/app.module.ts"];
  for (const [factory,expected] of [
    ["()=>new Local()",true],["()=>{const x=new Local(); return x;}",true],
    ["async ()=>{const x=await Local.build();return x;}",true],
    ["()=>{if (enabled) return new Local();return other;}",false],
    ["()=>{let x=new Local();return x;}",false],
    ["(Local:any)=>new Local()",false],["()=>Local.other()",false],
  ]) {
    const {graph}=await scanSource({...methodFiles,
      "src/data.ts":'export class LocalAdapter {static async build(){const x=new LocalAdapter(); return x;} static other(){return other;} lookup(){return 42;}}',
      "src/app.module.ts":moduleSource.replace("useClass:Local","useFactory:"+factory)});
    const call=paths(graph)("port").steps[2];
    if(expected){
      assert.equal(call.binding?.strategy,"useFactory",factory);
      assert.equal(call.label,"LocalAdapter.lookup");
    }else{
      assert.equal(call.gap?.kind,"binding",factory);
      assert.equal(call.binding,undefined);
    }
  }
});

test("AN01 · an array, a union and a provider from a foreign module cannot supply class methods",async()=>{
  const {graph}=await scanSource({"src/main.ts":`@Injectable() class FirstService { map(){return "wrong";} act(){return "wrong";} }
  @Injectable() class SecondService {act(){return 2;}}
  @Controller("demo") class DemoController {
    constructor(private readonly entries:FirstService[], private readonly client:FirstService|SecondService,
      @Inject("FOREIGN") private readonly foreign:FirstService){}
    @Get("entries") list(){return this.entries.map(x=>x.act());}
    @Get("either") run(){return this.client.act();}
    @Get("other") read(){return this.foreign.act();}
  }
  @Module({providers:[{provide:"FOREIGN",useClass:FirstService}]}) class OtherModule {}
  @Module({controllers:[DemoController]}) class DemoModule {}`});
  const flow=paths(graph);
  assert.equal(flow("entries").steps[2].label,"Array.map");
  assert.equal(flow("entries").steps[2].gap.kind,"collection");
  assert.equal(flow("either").steps[2].gap.kind,"ambiguous");
  assert.equal(flow("other").steps[2].gap.kind,"binding");
  assert.doesNotMatch(JSON.stringify(buildRequestIndex(graph).methods),/wrong/);
});
