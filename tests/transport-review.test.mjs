import assert from "node:assert/strict";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { buildCatalog, scanWorkspace } from "../dist/index.js";
import { combined } from "./fixtures/combined.mjs";
import { messaging } from "./fixtures/channels.mjs";

const registration=`import {GrpcMethod} from "@nestjs/microservices";
const CATALOG_SERVICE_NAME="Catalog";
function CatalogControllerMethods() {
  return function(constructor) {
    for(const method of ["list"]) {
      const descriptor=Reflect.getOwnPropertyDescriptor(constructor.prototype,method);
      GrpcMethod("Catalog",method)(constructor.prototype[method],method,descriptor);
    }
  };
}
throw Error("fixture-must-never-execute");
export { CATALOG_SERVICE_NAME, CatalogControllerMethods };`;

for (const installed of [false,true]) test("unary registrations from explicit "+(installed?"package exports":"ignored TypeScript")+" and typed factories",async()=>{
  const {dir,workspace,manifest}=await combined();
  const specifier=installed?"@demo/rpc/catalog":"../gen/catalog";
  const member=manifest.projects.find(p=>p.id==="catalog");
  const root=resolve(dir,"catalog");
  const source=resolve(root,"src/main.ts");
  const gateway=resolve(dir,"gateway/src/main.ts");
  const pkg="node_modules/@demo/rpc";
  const file=installed?pkg+"/dist/catalog.mjs":"gen/catalog.ts";
  const output=resolve(root,file);
  await mkdir(resolve(output,".."),{recursive:true});
  if(installed){
    await writeFile(resolve(root,pkg,"package.json"),JSON.stringify({
      name:"@demo/rpc",version:"1.1.0",exports:{"./*":{import:{default:"./dist/*.mjs"}}},
    }));
    await writeFile(output,registration);
  }else{
    await writeFile(resolve(root,".gitignore"),"gen/\n");
    await writeFile(output,registration.split("throw Error")[0].replace("const CATALOG","export const CATALOG")
      .replace("function Catalog","export function Catalog")
      .replace('for(const method of ["list"])','const grpcMethods=["list"]; for (const method of grpcMethods)'));
  }
  await writeFile(source,`import {CatalogControllerMethods} from "${specifier}";
    import {Controller} from "@nestjs/common";
    @Controller() @CatalogControllerMethods()
    export class PageController { list(){return { title:"ok" }} }`);
  const caller=`import {Controller,Get} from "@nestjs/common";
    import {CreateGrpcClient} from "@demo/nest-grpc";
    import {HttpService} from "@nestjs/axios";
    class CatalogGrpcClient extends CreateGrpcClient<CatalogServiceClient>("Catalog") {}
    @Controller() class OrdersController {
      constructor(private readonly client:CatalogGrpcClient,private readonly http:HttpService,private readonly fake:Other) {}
      @Get() list(){return this.client.list({});}
      @Get("remote") remote(){return this.http.axiosRef.get("https://billing.example.org/api");}
      @Get("local") local(){return this.fake.axiosRef.get("https://unrelated.example.org/path");}
    }`;
  await writeFile(gateway,caller);
  manifest.bindings[0].client="CatalogGrpcClient";
  manifest.bindings.push({...manifest.bindings[0],contract:"shop.v1.Other"});
  const scan=async()=>{
    await writeFile(workspace,JSON.stringify(manifest));
    return (await scanWorkspace({workspace})).graph;
  };
  const rpc=g=>g.workspace.links.find(l=>l.protocol==="grpc");
  assert.equal(rpc(await scan()).reason,"missing_handler");
  member.grpcDeclarations=[installed?"package:"+specifier:file];
  const graph=await scan();
  assert.equal(rpc(graph).handler,"catalog::method:PageController.list");
  assert.equal(rpc(graph).handlerDeclaration.file,"catalog/"+file);
  assert.ok(graph.workspace.links.some(l=>l.client==="billing.example.org"));
  assert.ok(!graph.workspace.links.some(l=>l.client==="unrelated.example.org"));
  assert.doesNotMatch(JSON.stringify(graph),/fixture-must-never-execute/);
  if(installed){
    const direct=registration.split("export {")[0]
      .replace("const CATALOG","export const CATALOG").replace("function Catalog","export function Catalog");
    await writeFile(output,direct);
    assert.equal(rpc(await scan()).handler,"catalog::method:PageController.list");
    for(const invalid of [direct.replace("export const","const"),direct.replace("export const","export let"),
      registration.replace("export {","export type {"),registration.replace("export { CATALOG","export { type CATALOG")]){
      await writeFile(output,invalid);
      await assert.rejects(scan,/invalid-grpc-declaration/);
    }
    await writeFile(output,direct);
  }
  await writeFile(output,(await readFile(output,"utf8")).replace('["list"]','["other"]'));
  assert.equal(rpc(await scan()).reason,"missing_handler");
  await writeFile(gateway,caller.replace('("Catalog") {}','("Catalog") {list(){ return []; }}'));
  assert.equal(rpc(await scan()),undefined);
});

test("a service declared under infra and a dependency without a declaration are distinct",async()=>{
  const {dir,workspace}=await combined();
  const root=resolve(dir,"gateway/src/infra");
  await mkdir(root);
  await writeFile(resolve(root,"billing.service.ts"),`import { Injectable } from "@nestjs/common";
    @Injectable() export class BillingService {
      constructor(private readonly cfg:ConfigService) {}
      price(){ return this.cfg.get("COST") }
    }`);
  const {graph}=await scanWorkspace({workspace});
  const {nodes}=buildCatalog(graph);
  assert.equal(nodes.find(n=>n.label==="BillingService").type,"service");
  assert.equal(nodes.find(n=>n.label==="BillingService").serviceReference,undefined);
  assert.equal(nodes.find(n=>n.label==="ConfigService").serviceReference,true);
});

test("two declared publishers may share subscribers only for matching symbolic prefixes",async()=>{
  const {workspace,manifest,dir}=await messaging();
  const cfg=manifest.channels[0];
  cfg.prefixVariable="EVENT_GROUP";
  cfg.prefix="";
  manifest.channels.push({...cfg,from:"gateway/main"});
  for(const member of ["cms","events","gateway"]){
    const source=resolve(dir,member,"src/main.ts");
    const code=await readFile(source,"utf8");
    const add=member==="gateway"?`
      @Controller() export class ExtraController {
        constructor(private kafka: ClientKafka) {}
        @Get() publish(){this.kafka.emit("page.created",{})}
      }`:"";
    const operator=member==="gateway"?"??":"||";
    await writeFile(source,`const prefix=process.env.EVENT_GROUP ${operator} ""; const topic=prefix+"page.created";\n`+
      (code+add).replaceAll('"page.created"',"topic"));
  }
  const scan=async()=>{
    await writeFile(workspace,JSON.stringify(manifest));
    return (await scanWorkspace({workspace})).graph.workspace.links.filter(l=>l.protocol==="kafka" && l.handler);
  };
  assert.equal((await scan()).length,4);
  const source=resolve(dir,"events/src/main.ts");
  const code=await readFile(source,"utf8");
  await writeFile(source,'const process={env:{EVENT_GROUP:"local"}};\n'+code);
  assert.equal((await scan()).length,0);
});

test("sibling applications sharing one topic require equivalent, explicit channel rules",async()=>{
  const {workspace,manifest,dir}=await messaging();
  const app=resolve(dir,"cms/apps/worker/src");
  await mkdir(app,{recursive:true});
  await writeFile(resolve(app,"main.ts"),`import {Controller,Get} from "@nestjs/common";
    @Controller() class WorkerController {
      constructor(private kafka:ClientKafka){}
      @Get() enqueue(){return this.kafka.emit("page.created",{})}
    }`);
  await mkdir(resolve(dir,"cms/apps/front"));
  await rename(resolve(dir,"cms/src"),resolve(dir,"cms/apps/front/src"));
  for (const item of [...manifest.bindings,...manifest.channels]) {
    if(item.from==="cms/main")item.from="cms/front";
    if(item.target==="cms/main")item.target="cms/front";
  }
  const channel=manifest.channels[0];
  const links=async()=>{
    await writeFile(workspace,JSON.stringify(manifest));
    const {graph}=await scanWorkspace({workspace});
    return graph.workspace.links.filter(l=>l.protocol==="kafka" && l.handler);
  };
  assert.equal((await links()).length,0);
  manifest.channels.push({...channel,from:"cms/worker"});
  assert.equal((await links()).length,4);
  manifest.channels.at(-1).cluster="different";
  assert.equal((await links()).length,0);
});
