import assert from "node:assert/strict";
import test from "node:test";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { scanSource } from "./fixtures/scan-source.mjs";
import { combined } from "./fixtures/combined.mjs";
import { buildCatalog, buildRequestIndex, requestEffects, scanWorkspace } from "../dist/index.js";

const models=`import {Model,Table} from "sequelize-typescript";
import {InjectModel} from "@nestjs/sequelize";
import {Controller,Get,Injectable} from "@nestjs/common";
@Table({tableName:"orders"}) class Order extends Model<Order>{}
@Injectable() class ParentService {
  constructor(@InjectModel(Order) private rows:typeof Order){}
  async get(id:number):Promise<Order>{return this.rows.findByPk(id)}
}`;

test("a row loaded by an inherited service, an upsert result and a raw query retain their exact sites",async()=>{
  const {graph}=await scanSource({"src/main.ts":models+`
    @Injectable() class OrdersService extends ParentService {
      async change(){
        const order=await this.get(1);
        await order.update({});
        await order.update({});
      }
    }
    @Controller("orders") class OrdersController {
      constructor(@InjectModel(Order) private db:typeof Order,private orders:OrdersService){}
      @Get() async inspect(){
        await this.orders.change();
        const [record]=await this.db.upsert({});
        await record.save();
        const connection=this.db.sequelize;
        await connection.query("UPDATE orders SET paid=true");
        return connection.query("SELECT count(*) FROM orders");
      }
      async later(){
        let row=null;
        try{row=await this.db.findOne({});}catch{}
        if(!row)return;
        await row.save();
      }
      async typed(order:Order){await order.destroy()}
    }`});
  const index=buildRequestIndex(graph);
  const result=requestEffects(index,index.routes[0].handlers[0].target);
  const effects=result.effects.filter(hit=>hit.action.label==="orders");
  assert.deepEqual(effects.filter(hit=>hit.action.kind==="write").map(h=>h.action.operation).sort(),
    ["Order.upsert","SQL UPDATE","save","update","update"].sort());
  assert.equal(effects.filter(h=>h.action.kind==="read").length,2);
  assert.equal(new Set(effects.map(h=>h.action.site.startLine)).size,7);
  assert.ok(effects.every(h=>h.action.inferred));
  for(const name of ["later","typed"])
    assert.ok(graph.edges.some(e=>e.from==="method:OrdersController."+name && e.type==="writes" && e.to==="table:orders"));
});

test("row detection rejects non-models, raw projections, mutable bindings, shadowed locals and unrelated SQL",async()=>{
  const {graph}=await scanSource({"src/main.ts":models+`
  @Controller() class OtherController {
    constructor(@InjectModel(Order) private db:typeof Order){}
    @Get() async run(client:any){
      const row=await this.db.findOne({raw:true});
      await row.update({});
      const ok=await this.db.findByPk(1);
      const f=async(ok:any)=>ok.save();
      let mutable=null;
      mutable=await this.db.findOne({});
      mutable=client;
      await mutable.save();
      await client.query("SELECT * FROM orders");
      await this.db.sequelize.query("SELECT * FROM other");
      await this.db.sequelize.query("UPDATE orders_archive SET n=1");
      await this.db.sequelize.query(\`UPDATE \${client} SET n=1\`);
      await this.db.sequelize.query(\`SELECT * FROM orders\${client}\`);
      return f(ok);
    }
  }`});
  assert.ok(!graph.edges.some(e=>e.from==="method:OtherController.run" && ["reads","writes"].includes(e.type)));
});

test("a dynamic HTTP site remains inspectable without inventing a host or counting unknown hosts as different APIs",async()=>{
  const {graph,risks}=await scanSource({"src/main.ts":`import {Controller,Get,Injectable} from "@nestjs/common";
    import {HttpService} from "@nestjs/axios";
    @Injectable() class RelayService {
      constructor(private http:HttpService){}
      first(url:string){return fetch(url)}
      second(url:string){return this.http.axiosRef
        .post<Result>(url)}
      third(url:string){return fetch(url)}
      fourth(url:string){return fetch(url)}
      local(fetch:any){return fetch("https://invalid.example/")}
    }
    @Controller() class RelayController {
      constructor(private relay:RelayService){}
      @Get() read(){return this.relay.first("dynamic")}
    }`});
  const sites=buildCatalog(graph).edges.filter(e=>e.httpBoundary);
  assert.equal(sites.length,4);
  assert.ok(sites.some(e=>e.from.endsWith(".second") && e.lines[0]===6));
  assert.ok(sites.every(e=>e.lines.length===1));
  assert.ok(!sites.some(e=>e.from.endsWith(".local")));
  assert.ok(!risks.some(r=>r.type==="too-many-external-apis"));
  const index=buildRequestIndex(graph);
  const [effect]=requestEffects(index,index.routes[0].handlers[0].target).effects;
  assert.equal(effect.action.rule,"http-boundary");
  assert.equal(effect.action.remote,undefined);
});

test("a shared controller is bound only when one bootstrap registers this exact gRPC package",async()=>{
  const {dir,workspace}=await combined();
  const file=resolve(dir,"catalog/src/main.ts");
  const source=`import {Controller,Module} from "@nestjs/common";
  import {NestFactory} from "@nestjs/core";
  import {GrpcMethod,Transport} from "@nestjs/microservices";
  @Controller() class CatalogController {@GrpcMethod("Catalog","List") list(){return []}}
  @Module({controllers:[CatalogController]}) class CatalogModule {}
  @Module({imports:[CatalogModule]}) class FrontModule {}
  async function bootstrap(){
    const app=await NestFactory.create(CatalogModule);
    const http=await NestFactory.create(FrontModule);
    REGISTER
  }`;
  const registration='app.connectMicroservice({transport:Transport.GRPC,options:{package:["shop.v1"]}});';
  const scan=async options=>{
    await writeFile(file,source.replace("REGISTER",options));
    const {graph}=await scanWorkspace({workspace});
    return graph.workspace.links.find(l=>l.protocol==="grpc");
  };
  assert.equal((await scan("")).handler,undefined);
  assert.equal((await scan(registration)).handler,"catalog::method:CatalogController.list");
  assert.equal((await scan(registration.replace("shop.v1","other.v1"))).handler,undefined);
  assert.equal((await scan(registration+registration.replace("app.","http."))).handler,undefined);
});

test("a delegated use case is a valid service boundary and external references do not need local unit tests",async()=>{
  const {risks}=await scanSource({"src/application/run.ts":`
    import {Controller,Get} from "@nestjs/common";
    export class ReadData {execute(){return []}}
    @Controller() class ReadController {
      constructor(private useCase:ReadData,private external:UnknownService){}
      @Get() get(){return this.useCase.execute()}
    }`});
  assert.ok(!risks.some(r=>["route-without-service","missing-service-test"].includes(r.type)));
});

test("a factory forwards each injected class to the corresponding use case parameter, including reordered arguments",async()=>{
  const sample=async inject=>{
    const {graph}=await scanSource({"src/application/order.ts":`
      import {Module,Controller,Get,Injectable} from "@nestjs/common";
      abstract class Store {abstract persist():void}
      @Injectable() class Local extends Store {persist(){}}
      @Injectable() class Other {persist(){}}
      class Submit {
        constructor(private store:Store,private other:Other){}
        execute(){this.store.persist()}
      }
      @Controller() class Orders {
        constructor(private submit:Submit){}
        @Get() run(){this.submit.execute()}
      }
      @Module({controllers:[Orders],providers:[
        Other,{provide:Store,useClass:Local},
        {provide:Submit,inject:[${inject}],useFactory:(other:Other,store:Store)=>{return new Submit(store,other)}}
      ]}) class AppModule {}`});
    const index=buildRequestIndex(graph);
    assert.ok(graph.nodes.some(node=>node.type==="use_case" && node.label==="Submit"));
    return index.methods["method:Submit.execute"].actions[0];
  };
  const hit=await sample("Other,Store");
  assert.equal(hit.target,"method:Local.persist");
  assert.equal(hit.binding?.strategy,"useClass");
  assert.notEqual((await sample("Store,Other")).target,hit.target);
});

test("guarded row loads can update inside a transaction, shorthand raw and reassignment stay unresolved",async()=>{
  const {graph}=await scanSource({"src/main.ts":models+
    '@Controller("orders") class ChangeController {constructor(@InjectModel(Order) private db:typeof Order){}'+
    '@Get() async run(flag:boolean,transaction:any,raw:boolean){let row:Order;'+
    'if(flag) row=await this.db.findByPk(1,{rejectOnEmpty:true,transaction});'+
    'await prepare({databaseEntity:row,row},[row]);'+
    'await tx(async()=>{if(flag) await row.update({name:title},{transaction})});'+
    'const object=await this.db.findOne({raw,transaction});await object.update({fake:1});'+
    'let x:Order;x=await this.db.findByPk(1);({x}=other);x.update({bad:1});'+
    'let y:Order;y=await this.db.findByPk(1);({value:[y]}=other);y.update({bad:1});'+
    'let z:Order;z=await this.db.findByPk(1);for(z of items)z.update({bad:1});'+
    'let mixed:Order;mixed=await this.db.findByPk(1);mixed=other;await mixed.update({other:1});}}'});
  const writes=buildRequestIndex(graph).methods["method:ChangeController.run"].actions.filter(a=>a.kind==="write");
  assert.deepEqual(writes.map(a=>[a.label,a.site.fields]),[["orders",{data:["name"]}]]);
});
