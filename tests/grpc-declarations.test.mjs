import assert from "node:assert/strict";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { checkWorkspace, scanWorkspace } from "../dist/index.js";
import { combined } from "./fixtures/combined.mjs";

const path="gen/catalog.ts";
const declaration='export const CATALOG_SERVICE_NAME = "Catalog";';
const contents=[
  "export const OTHER_VALUE = 'unrelated-private-value';",declaration,
  'export const OTHER_SERVICE_NAME = "UnrelatedService";',
  '@Controller("hidden") class PrivateController { @Get() hidden(){} }',
].join("\n");

async function setup() {
  const {dir,workspace,manifest}=await combined();
  for (const id of ["gateway","catalog"]) {
    const root=resolve(dir,id);
    await mkdir(resolve(root,"gen"));
    await writeFile(resolve(root,".gitignore"),"gen/\n");
    await writeFile(resolve(root,"tsconfig.json"),JSON.stringify({
      compilerOptions:{baseUrl:".",paths:{"@rpc/*":["gen/*"]},experimentalDecorators:true},
    }));
    await writeFile(resolve(root,path),contents);
    await writeFile(resolve(root,"gen/other.ts"),declaration.replace('Catalog','Different'));
    const file=resolve(root,"src/main.ts");
    await writeFile(file,'import { CATALOG_SERVICE_NAME as RPC } from "@rpc/catalog";\n'+
      (await readFile(file,"utf8")).replace('"Catalog"','RPC'));
  }
  const select=(id,paths)=>{manifest.projects.find(p=>p.id===id).grpcDeclarations=paths};
  const save=()=>writeFile(workspace,JSON.stringify(manifest));
  const scan=async()=>{
    await save();
    const result=await scanWorkspace({workspace});
    const rpc=result.graph.workspace.links.find(l=>l.protocol==="grpc");
    return {...result,rpc};
  };
  return {dir,workspace,select,save,scan};
}

test("only explicitly named ignored modules resolve gRPC constants, with provenance and cache invalidation",async()=>{
  const {dir,select,scan}=await setup();
  const first=await scan();
  assert.equal(first.rpc.reason,"unknown_service");
  select("gateway",["gen/other.ts"]);
  assert.equal((await scan()).rpc.reason,"unknown_service");
  select("gateway",[path,"gen/other.ts"]);
  assert.equal((await scan()).rpc.reason,"missing_handler");
  select("catalog",[path]);
  const {rpc,graph,metadata}=await scan();
  assert.equal(rpc.handler,"catalog::method:PageController.list");
  assert.deepEqual(rpc.serviceDeclaration,{name:"CATALOG_SERVICE_NAME",service:"Catalog",file:"gateway/"+path,startLine:2});
  assert.equal(rpc.handlerDeclaration.file,"catalog/"+path);
  assert.equal(metadata.filesScanned,first.metadata.filesScanned);
  assert.equal(graph.nodes.some(n=>n.file?.includes("/gen/")),false);
  assert.doesNotMatch(JSON.stringify(graph),/unrelated-private-value|PrivateController|UnrelatedService/);
  assert.equal((await scan()).metadata.cacheHit,true);
  await writeFile(resolve(dir,"gateway",path),declaration.replace("Catalog","Different"));
  const changed=await scan();
  assert.equal(changed.metadata.cacheHit,false);
  assert.equal(changed.rpc.reason,"missing_contract");
  assert.equal(changed.rpc.handler,undefined);
  await writeFile(resolve(dir,"gateway",path),contents);
  assert.equal((await scan()).rpc.handler,rpc.handler);
  select("gateway",undefined);
  assert.equal((await scan()).rpc.reason,"unknown_service");
});

test("type-only imports, shadowed names and invalid declarations do not prove a service",async()=>{
  const {dir,select,scan,save,workspace}=await setup();
  select("gateway",[path]);
  select("catalog",[path]);
  const file=resolve(dir,"gateway/src/main.ts");
  const code=await readFile(file,"utf8");
  for (const update of [code.replace("import {","import type {"),code.replace("list() {","list(RPC:string) {")]) {
    await writeFile(file,update);
    assert.equal((await scan()).rpc.reason,"unknown_service");
  }
  await save();
  for (const text of [declaration+"\n"+declaration,declaration.replace('"Catalog"',"getName()"),declaration.replace("const","let")]) {
    await writeFile(resolve(dir,"gateway",path),text);
    assert.equal((await checkWorkspace(workspace)).status,"invalid");
  }
});

test("grpcDeclarations forbids traversals, links, general source files, output folders and CLI exclusions",async()=>{
  const {dir,workspace,select,save}=await setup();
  const root=resolve(dir,"gateway");
  await writeFile(resolve(root,".gitignore"),"gen/\nnode_modules/\n");
  await mkdir(resolve(root,"node_modules"));
  await writeFile(resolve(root,"node_modules/extra.ts"),declaration);
  const rejected=["../catalog/gen/catalog.ts","gen/../gen/catalog.ts","gen/*.ts","src/main.ts","node_modules/extra.ts","gen/missing.ts"];
  if (process.platform!=="win32") {
    await symlink(resolve(root,path),resolve(root,"gen/link.ts"));
    await symlink(resolve(dir,"catalog/gen"),resolve(root,"gen/linked"),"dir");
    rejected.push("gen/link.ts","gen/linked/catalog.ts");
  }
  for (const value of rejected) {
    select("gateway",[value]);
    await save();
    assert.equal((await checkWorkspace(workspace)).status,"invalid",value);
  }
  select("gateway",[path]);
  await save();
  await assert.rejects(scanWorkspace({workspace,ignore:["gen/"]}),/invalid-grpc-declaration/);
});

test("an RPC acronym needs generated method evidence and a unique wire spelling",async()=>{
  const {dir,select,scan}=await setup();
  for(const id of ["gateway","catalog"])select(id,[path]);
  for(const [name,from,to] of [["gateway/src/main.ts","rpc.list(","rpc.getUrl("],
    ["catalog/src/main.ts",'"List"','"GetURL"'],["contract/catalog.proto","rpc List(","rpc GetURL("]]) {
    const file=resolve(dir,name);
    await writeFile(file,(await readFile(file,"utf8")).replace(from,to));
  }
  assert.equal((await scan()).rpc.reason,"missing_contract");
  const generated=declaration+'\nimport {GrpcMethod} from "@nestjs/microservices";'+
    'export function CatalogControllerMethods(){return function(constructor){for(const method of ["getUrl"]){'+
    'const descriptor=Reflect.getOwnPropertyDescriptor(constructor.prototype,method);'+
    'GrpcMethod("Catalog",method)(constructor.prototype[method],method,descriptor);}}}';
  await writeFile(resolve(dir,"gateway",path),generated);
  const {rpc}=await scan();
  assert.equal(rpc.status,"linked");
  assert.equal(rpc.operation,"shop.v1.Catalog.GetURL");
  const receiver=resolve(dir,"catalog/src/main.ts");
  await writeFile(receiver,(await readFile(receiver,"utf8")).replace('"GetURL"','"GetUrl"'));
  assert.equal((await scan()).rpc.reason,"missing_handler");
  await writeFile(resolve(dir,"catalog",path),generated);
  await writeFile(receiver,`
    import {Controller} from "@nestjs/common";
    import {CatalogControllerMethods} from "@rpc/catalog";
    @Controller() @CatalogControllerMethods()
    class PageController { getUrl(){return {title:"item"}} }`);
  const both=await scan();
  assert.equal(both.rpc.status,"linked");
  assert.equal(both.rpc.handler,"catalog::method:PageController.getUrl");
  assert.equal(both.rpc.handlerDeclaration.name,"CatalogControllerMethods");
  assert.equal(both.rpc.operation,"shop.v1.Catalog.GetURL");
  const proto=resolve(dir,"contract/catalog.proto");
  await writeFile(proto,(await readFile(proto,"utf8")).replace("rpc GetURL(","rpc GetUrl(Empty) returns (Page); rpc GetURL("));
  assert.equal((await scan()).rpc.reason,"multiple_contracts");
});

test("named generated imports offer a local review path without connecting handlers, clones or unrelated services",async()=>{
  const {dir,workspace,manifest}=await combined();
  manifest.bindings=[];
  await writeFile(workspace,JSON.stringify(manifest));
  const controller=`
    import {Controller} from "@nestjs/common";
    import {BooksServiceControllerMethods as Register} from "@sdk/books";
    @Controller() @Register() class LibraryController {
      list(){ return [] }
      private erase(){}
    }`;
  const client=`
    import {Controller,Get} from "@nestjs/common";
    import {BOOKS_SERVICE_NAME as TOKEN} from "@sdk/books";
    @Controller("books") class ReaderController {
      constructor(private readonly client: ClientGrpc){}
      @Get() read(){const rpc=this.client.getService(TOKEN);return rpc.list({})}
      @Get("admin") admin(){const rpc=this.client.getService(TOKEN);return rpc.erase({})}
    }`;
  await writeFile(resolve(dir,"gateway/src/main.ts"),client);
  await writeFile(resolve(dir,"gateway/src/receiver.ts"),controller);
  await writeFile(resolve(dir,"catalog/src/main.ts"),controller);
  const {buildRequestIndex,requestFlow}=await import("../dist/index.js");
  const {graph}=await scanWorkspace({workspace});
  const hint=graph.workspace.links.find(l=>l.operation.endsWith(".list"));
  const id="gateway::method:LibraryController.list";
  assert.equal(hint.review.importHint,"@sdk/books");
  assert.deepEqual(hint.review.possibleEntries,[id]);
  assert.equal(hint.reason,"unknown_service");
  assert.equal(hint.handler,undefined);
  const index=buildRequestIndex(graph);
  assert.equal(index.reviewMethods[id].file,"gateway/src/receiver.ts");
  assert.ok(!requestFlow(index,"gateway::route:GET:/books").steps.some(s=>s.target===id));
  const missing=graph.workspace.links.find(l=>l.operation.endsWith(".erase"));
  assert.deepEqual(missing.review.possibleEntries,[]);
  assert.deepEqual(missing.review.serviceImport,{module:"@sdk/books",name:"BOOKS_SERVICE_NAME"});
  assert.equal(missing.handler,undefined);
  await writeFile(resolve(dir,"gateway/src/receiver.ts"),controller.replace("@sdk/books","@other/books"));
  const fresh=await scanWorkspace({workspace});
  assert.deepEqual(fresh.graph.workspace.links.find(l=>l.operation.endsWith(".list")).review.possibleEntries,[]);
});

test("explicit Nest gRPC hints use the wire method and the same imported service token",async()=>{
  const {dir,workspace,manifest}=await combined();
  await writeFile(workspace,JSON.stringify({...manifest,bindings:[]}));
  await writeFile(resolve(dir,"gateway/src/main.ts"),`
    import {Controller,Get} from "@nestjs/common";
    import {GrpcMethod} from "@nestjs/microservices";
    import {BOOKS_SERVICE_NAME as TOKEN,OTHER_SERVICE_NAME} from "@sdk/books";
    @Controller() class Handler {
      @GrpcMethod(TOKEN,"List") fetchAll(){return []}
      @GrpcMethod(OTHER_SERVICE_NAME,"List") other(){return []}
      @GrpcMethod(TOKEN,"Hidden") list(){return []}
    }
    @Controller("books") class Reader {
      constructor(private readonly client: ClientGrpc){}
      @Get() read(){const rpc=this.client.getService(TOKEN);return rpc.list({})}
    }`);
  const {graph}=await scanWorkspace({workspace});
  const call=graph.workspace.links.find(l=>l.operation.endsWith(".list"));
  assert.equal(call.status,"unresolved");
  assert.deepEqual(call.review.possibleEntries,["gateway::method:Handler.fetchAll"]);
  assert.equal(call.handler,undefined);
});
