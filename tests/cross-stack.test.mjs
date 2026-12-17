import { testDirectory } from "./temp.mjs";
import {test} from "node:test";
import assert from "node:assert/strict";
import {writeFile,symlink,mkdir,readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {requestAdvice,requestFlow,buildRequestIndex,clientCallers} from "../dist/index.js";
import {writeSources,scanSource} from "./fixtures/scan-source.mjs";

import {discover,cross,receiver,proto,installFactoryFixture} from "./fixtures/cross-stack.mjs";

test("discovery traces an inferred local RPC only with a unique contract, import, listener and application",async()=>{
  const root=await cross();
  const run=async ignore=>(await discover(root,ignore)).graph;
  const graph=await run();
  const l=graph.workspace.links[0];
  assert.equal(l.status,"linked");
  assert.equal(l.automatic.module,"@sdk/books");
  assert.equal(l.operation,"books.v1.BooksService.List");
  assert.deepEqual(l.applications,{from:"web",to:"library"});
  const index=buildRequestIndex(graph);
  const flow=requestFlow(index,index.routes[0].id);
  assert.equal(flow.steps.at(-1).target,l.handler);
  assert.equal(requestFlow(index,l.handler).steps[1].rule,"grpc.inferred");
  assert.ok(flow.steps.at(-1).inferred);
  assert.equal((await run()).workspace.links[0].handler,l.handler);
  assert.equal((await run(["node_modules/"])).workspace.links[0].handler,undefined);
  await writeFile(resolve(root,"app/apps/library/src/main.ts"),receiver.replace("books.v1","other.v1"));
  assert.equal((await run()).workspace.links[0].handler,undefined);
  await writeFile(resolve(root,"app/apps/library/src/main.ts"),receiver);
  await writeFile(resolve(root,"app/node_modules/@demo/contracts/proto/books.proto"),proto.replace("List(","ListAll("));
  assert.equal((await run()).workspace.links[0].handler,undefined);
  await writeFile(resolve(root,"app/node_modules/@demo/contracts/proto/books.proto"),proto);
  await writeFile(resolve(root,"app/apps/library/src/other.ts"),receiver.replaceAll("BooksController","Duplicate"));
  const duplicate=(await run()).workspace.links[0];
  assert.equal(duplicate.status,"ambiguous");
  assert.equal(duplicate.candidates.length,2);
  assert.equal(duplicate.handler,undefined);
});

test("Go paths preserve groups and direct calls, skip tests, comments, dynamic prefixes and unrelated packages",async()=>{
  const {graph}=await scanSource({
    "package.json":'{"name":"shop"}',
    "api/http.go":`package api
      import "net/http"
      const books = "/books"
      func register(r *app.Router){
        r.Route("/v1",func(g *app.Router){
          g.Group(func(a *app.Router){ a.GET(books+"/{id}",getBook) })
        })
        r.Route("/more",func(r *app.Router){ r.GET("/books",getBook) })
        r.GET("/outside",getBook)
        r.Route(prefix,func(x *app.Router){x.GET("/wrong",getBook)})
        mux:=http.NewServeMux()
        server:=&Server{}
        mux.HandleFunc("GET /ready",server.ready)
        // mux.HandleFunc("GET /fake",getBook)
        s:="token test"
      }
      func (s *Server) ready(w http.ResponseWriter,r *http.Request){ }
      func getBook(){ helper(); token:="never-in-atlas" }`,
    "api/helper.go":"package api\nfunc helper(){}",
    "api/helper_test.go":"package api\nfunc helper(){}",
    "other/helper.go":"package other\nfunc helper(){}",
  });
  const f=buildRequestIndex(graph);
  assert.deepEqual(f.routes.map(r=>r.label).sort(),["GET /more/books","GET /outside","GET /ready","GET /v1/books/{id}"]);
  const flow=requestFlow(f,f.routes.find(r=>r.label.includes("books")).id);
  assert.equal(flow.steps[1].rule,"go.handler");
  assert.equal(flow.steps.at(-1).label,"helper");
  assert.equal(f.methods[flow.steps.at(-1).target].file,"api/helper.go");
  assert.ok(!JSON.stringify(graph).includes("never-in-atlas"));
});

test("ts-rest client bindings use the selected checkout via an exact development link and preserve conflicting versions",async()=>{
  const temp=testDirectory("atlas-linked-contract-");
  const root=resolve(temp,"alias");
  const physical=resolve(temp,"workspace");
  await mkdir(physical);
  await symlink(physical,root,"junction");
  const source=resolve(root,"sdk");
  await writeSources(source,{"package.json":JSON.stringify({name:"@store/api",main:"index.ts",version:"2.0.0"}),
    "index.ts":'export const schema={catalog:{books:{method:"GET",path:"/books"}}};'});
  const client=resolve(root,"client");
  await writeSources(client,{"package.json":JSON.stringify({name:"client",dependencies:{react:"19","@store/api":"1.0.0"}}),
    "api.ts":'import {initClient as build} from "@ts-rest/core";import {schema} from "@store/api";export const client=build(schema,{});',
    "books.tsx":`import {client as httpClient} from "./api";
      export function Books(){httpClient.catalog.books();return <p>Books</p>}
      function hidden(httpClient:any){httpClient.catalog.books()}`});
  await writeSources(resolve(root,"api"),{"src/main.ts":'import {Controller,Get} from "@nestjs/common";@Controller("books") class ShopController {@Get() list(){return []}}'});
  await mkdir(resolve(client,"node_modules/@store"),{recursive:true});
  await symlink(source,resolve(client,"node_modules/@store/api"),"junction");
  const f=buildRequestIndex((await discover(root)).graph);
  const callers=clientCallers(f.clients,f.routes,f);
  assert.equal(callers.length,1);
  assert.equal(callers[0].unit.name,"Books");
  assert.equal(callers[0].request.contract.version,"2.0.0");
  assert.equal(callers[0].request.contract.requested,"1.0.0");
  const excluded=buildRequestIndex((await discover(root,["node_modules/"])).graph);
  assert.equal(clientCallers(excluded.clients,excluded.routes,excluded).length,0);
});

test("grpc-js factory stays separate when only the operation is shared across two package versions",async()=>{
  const root=await cross();
  await installFactoryFixture(root);
  const graph=(await discover(root)).graph;
  const [link]=graph.workspace.links;
  assert.equal(link.status,"unresolved");
  assert.equal(link.handler,undefined);
  const [id]=link.review.possibleEntries;
  assert.equal(link.reason,"unverified_rpc_address");
  assert.deepEqual(link.review.factories,{client:"1.0.0",servers:{[id]:"0.8.0"}});
  assert.equal(link.review.protoFiles[id],"same");
  await writeFile(resolve(root,"service/node_modules/@demo/contracts/proto/books.proto"),proto+"\n// independent change");
  const [changed]=(await discover(root)).graph.workspace.links;
  assert.equal(changed.review.protoFiles[id],"different");
  assert.equal(changed.handler,undefined);
  const f=buildRequestIndex(graph);
  assert.equal(f.background.filter(b=>b.project==="service").length,1);
  assert.equal(requestFlow(f,id).steps.at(-1).label,"Books.all");
  assert.ok(requestFlow(f,id).steps[1].inferred);
  assert.ok(!requestFlow(f,f.routes[0].id).steps.some(s=>s.target===id));
  await writeFile(resolve(root,"service/node_modules/@demo/contracts/proto/books.proto"),proto.replace("List(","Index("));
  assert.deepEqual((await discover(root)).graph.workspace.links[0].review.possibleEntries,[]);
});

test("advice refers to distinct reachable source sites, never duplicate traversals or counts of executions",()=>{
  const read=(line)=>({kind:"read",target:"table:A",evidence:[{file:"repo.ts",lines:[line,line]}]});
  const s=[{evidence:[]},{evidence:[]},read(1),read(1),{...read(2),cycle:true}];
  assert.deepEqual(requestAdvice(s),[]);
  s.push(read(3),{...read(4),kind:"write"},{...read(6),kind:"publish"});
  assert.deepEqual(requestAdvice(s),[{kind:"writeAndPublish",steps:[6,7]},{kind:"repeatedRead",steps:[2,5]}]);
});

test("an explicit local gRPC decorator has to agree with the installed client and listener",async()=>{
  const root=await cross();
  const file=resolve(root,"app/apps/library/src/main.ts");
  const explicit=receiver.replace('import {BooksServiceControllerMethods} from "@sdk/books";',
    'import {GrpcMethod} from "@nestjs/microservices";const SERVICE="BooksService";')
    .replace('@BooksServiceControllerMethods() class BooksController { list()', 'class BooksController { @GrpcMethod(SERVICE,"list") list()');
  const link=async()=> (await discover(root)).graph.workspace.links[0];
  await writeFile(file,explicit);
  assert.ok((await link()).automatic.decorator);
  await writeFile(file,explicit.replace("books.v1","orders.v1"));
  assert.equal((await link()).handler,undefined);
  await writeFile(file,explicit.replace("BooksService","OtherService"));
  assert.equal((await link()).handler,undefined);
  await writeFile(file,explicit);
  await writeFile(resolve(root,"app/apps/library/src/conflict.ts"),receiver.replaceAll("BooksController","Duplicate"));
  assert.equal((await link()).status,"ambiguous");
});

test("a static controller registration takes precedence over a detached declaration but not a conditional registration",async()=>{
  const root=await cross();
  const path=resolve(root,"app/apps/library/src/retired.ts");
  const orphan=receiver.split("@Module(")[0].replaceAll("BooksController","Retired");
  await writeFile(path,orphan);
  const [link]=(await discover(root)).graph.workspace.links;
  assert.equal(link.status,"linked");
  assert.match(link.handler,/BooksController/);
  assert.deepEqual(link.automatic.otherDeclarations.map(n=>n.label),["Retired.list"]);
  await writeFile(path,orphan+'\n@Module({controllers: enabled ? [Retired] : []}) class Branch {}');
  const [conditional]=(await discover(root)).graph.workspace.links;
  assert.equal(conditional.status,"ambiguous");
  assert.equal(conditional.handler,undefined);
});

test("a shared gRPC caller needs a unique application reachable through local calls",async()=>{
  const root=await cross();
  const app=resolve(root,"app");
  const pkg=await readFile(resolve(app,"package.json"));
  const front=`
    import {Controller, Get, Module} from "@nestjs/common";
    import {NestFactory} from "@nestjs/core";
    import {SharedBooks} from "../../../libs/shop";
    @Controller("books") class WebController {
      constructor(private shared:SharedBooks){}
      @Get() home(){return this.shared.list()}
    }
    @Module({controllers:[WebController]}) class WebModule {}
    async function boot(){const app=await NestFactory.create(WebModule)}`;
  await writeSources(app,{
    "package.json":pkg,
    "libs/shop.ts":`
      import {Inject,Injectable} from "@nestjs/common";
      import {BOOKS_SERVICE_NAME} from "@sdk/books";
      @Injectable() export class SharedBooks {
        constructor(@Inject("books.v1") private client:ClientGrpc){}
        list(){const books=this.client.getService(BOOKS_SERVICE_NAME);return books.list({})}
      }`,
    "apps/web/src/main.ts":""
  });
  const scan=async()=>(await discover(root)).graph.workspace.links[0];
  assert.equal((await scan()).reason,"unknown_sender");
  await writeFile(resolve(app,"apps/web/src/main.ts"),front);
  const link=await scan();
  assert.equal(link.status,"linked");
  assert.deepEqual(link.applications,{from:"web",to:"library"});
  assert.equal(link.automatic.senderEvidence.label,"WebController.home");
  await writeSources(app,{"package.json":pkg,"apps/mobile/src/main.ts":front.replaceAll("Web","Mobile")});
  const many=await scan();
  assert.equal(many.reason,"shared_sender");
  assert.deepEqual(many.review.from,["app/mobile","app/web"]);
  assert.equal(many.handler,undefined);
});

test("shared gRPC clients preserve both senders and require equivalent registrations for each",async()=>{
  const root=await cross();
  const app=resolve(root,"app");
  const pkg=await readFile(resolve(app,"package.json"));
  const url="address(process.env.BOOKS_HOST, process.env.BOOKS_PORT)";
  const registration=`Rpc.register({clients:[
    {name:"books.v1",transport:Protocol.GRPC,options:{package:["books.v1"],url:${url}}}
  ]})`;
  const front=(name,imports=registration)=>`
    import {Controller, Get, Module} from "@nestjs/common";
    import {ClientsModule as Rpc, Transport as Protocol} from "@nestjs/microservices";
    import {NestFactory} from "@nestjs/core";
    import {SharedClient} from "../../../libs/client";
    function address(host:string,port:string){return host+":"+port}
    @Controller("books") class ${name}Controller {
      constructor(private shared:SharedClient){}
      @Get() home(){return this.shared
        /* formatters split the receiver and method */ .list().pipe(map(x=>x))}
    }
    @Module({controllers:[${name}Controller],imports:[${imports}]}) class ${name}Module {}
    async function boot(){await NestFactory.create(${name}Module)}`;
  await writeSources(app,{
    "package.json":pkg,
    "libs/client.ts":`
      import {Inject,Injectable} from "@nestjs/common";
      import {BOOKS_SERVICE_NAME} from "@sdk/books";
      @Injectable() export class SharedClient {
        constructor(@Inject("books.v1") private client:ClientGrpc){}
        list(){const books=this.client
          .getService(BOOKS_SERVICE_NAME);return books.list({})}
      }`,
    "apps/web/src/main.ts":'import * as process from "node:process";\n'+front("Web"),
    "apps/mobile/src/main.ts":front("Mobile"),
  });
  const graph=(await discover(root)).graph;
  const [link]=graph.workspace.links;
  assert.equal(link.status,"linked");
  assert.deepEqual(link.applications,{fromApps:["mobile","web"],to:"library"});
  assert.deepEqual(link.grpcClients.map(c=>[c.app,c.variables,c.file]),["mobile","web"].map(app=>[app,["BOOKS_HOST","BOOKS_PORT"],"app/apps/"+app+"/src/main.ts"]));
  const index=buildRequestIndex(graph);
  assert.equal(index.routes.length,2);
  for (const route of index.routes) {
    const flow=requestFlow(index,route.id);
    assert.equal(flow.steps.at(-1).target,link.handler);
    assert.equal(flow.steps.filter(s=>s.remote).length,1);
  }
  const mobile=resolve(app,"apps/mobile/src/main.ts");
  for(const modified of [
    front("Mobile",registration.replace("BOOKS_HOST","ANOTHER_HOST")),
    front("Mobile",registration.replace('["books.v1"]','["another.v1"]')),
    front("Mobile",registration.replace(url,'"private.invalid:"+process.env.BOOKS_HOST+process.env.BOOKS_PORT')),
    front("Mobile",registration+","+registration),
    front("Mobile","...(enabled?["+registration+"]:[])"),
    front("Mobile").replace("@nestjs/microservices","other-library"),
    'const process={env:{}};'+front("Mobile"),
    'import * as process from "unrelated";'+front("Mobile"),
    front("Mobile").replace('host+":"+port','host+".private.invalid:"+port'),
  ]){
    await writeFile(mobile,modified);
    const [unresolved]=(await discover(root)).graph.workspace.links;
    assert.equal(unresolved.status,"unresolved");
    assert.equal(unresolved.reason,"shared_sender");
    assert.equal(unresolved.handler,undefined);
    assert.doesNotMatch(JSON.stringify(unresolved),/private\.invalid/);
  }
});

test("formatting keeps local service calls and ORM evidence without flattening dynamic receivers",async()=>{
  const {graph}=await scanSource({"src/main.ts":`
    @Controller("search") class Api {
      constructor(private service:BookService){}
      @Get() route(){return this
        .service
        .run()}
      @Get("literal") literal(){this.service["run"]()}
      @Get("unrelated") unrelated(key:string){this.service[key]();this.factory().run()}
    }
    @Injectable() class BookService {
      constructor(private prisma:PrismaService){}
      run(){return this /* keep this site */
        .prisma.book
        .findMany()}
    }
  `});
  const index=buildRequestIndex(graph);
  const route=index.routes.find(r=>r.label==="GET /search");
  const flow=requestFlow(index,route.id);
  assert.ok(flow.steps.some(s=>s.label==="BookService.run"));
  assert.equal(flow.steps.at(-1).kind,"read");
  const literal=index.routes.find(r=>r.label.endsWith("/literal"));
  assert.equal(requestFlow(index,literal.id).steps.at(-1).kind,"read");
  const other=index.routes.find(r=>r.label.endsWith("/unrelated"));
  assert.ok(requestFlow(index,other.id).warnings.includes("unresolved_call"));
  assert.ok(!requestFlow(index,other.id).steps.some(s=>s.label==="BookService.run"));
});

test("class-based gRPC registrations expose only address keys and never select a handler",async()=>{
  const root=await cross();
  const dir=resolve(root,"app/apps/web/src");
  const client=`
    import {CreateGrpcClient} from "@demo/nest-grpc";
    export class CatalogGrpcClient extends CreateGrpcClient<CatalogService>("Catalog") {}`;
  const main=`
    import {Controller,Get,Module} from "@nestjs/common";
    import {NestFactory} from "@nestjs/core";
    import {GrpcModule as Clients} from "@demo/nest-grpc";
    import {CatalogGrpcClient} from "./catalog";
    import {CatalogGrpcClient as Other} from "./other";
    const registration=Clients.register({
      url:process.env.CATALOG_URL,
      ...(enabled && {auth:process.env.PRIVATE_SETTING}),
      Client:CatalogGrpcClient,
    });
    @Controller("items") class WebController {
      constructor(private readonly client:CatalogGrpcClient){}
      @Get() home(){return this.client.list({})}
    }
    @Module({controllers:[WebController],imports:[
      registration,Clients.register({Client:Other,url:process.env.UNRELATED_URL})
    ]}) class WebModule {}
    async function boot(){await NestFactory.create(WebModule)}`;
  await writeSources(dir,{"catalog.ts":client,"other.ts":client});
  const check=async(source,variable)=>{
    await writeFile(resolve(dir,"main.ts"),source);
    const [link]=(await discover(root)).graph.workspace.links;
    assert.equal(link.status,"unresolved");
    assert.equal(link.handler,undefined);
    assert.deepEqual(link.grpcClients?.map(c=>[c.app,c.file,c.variables]),
      variable?[["web","app/apps/web/src/main.ts",[variable]]]:undefined);
    assert.doesNotMatch(JSON.stringify(link),/PRIVATE_SETTING|UNRELATED_URL|invalid\.example/);
  };
  await check(main,"CATALOG_URL");
  const asyncClient=main.replace("Clients.register({","Clients.registerAsync({")
    .replace("url:process.env.CATALOG_URL",`useFactory:(settings:ApplicationConfigService)=>({
      url:settings.get("CATALOG_RPC_URL"),auth:settings.get("PRIVATE_SETTING")
    })`);
  await check(asyncClient,"CATALOG_RPC_URL");
  await check(asyncClient,"CATALOG_RPC_URL");
  await check(main.replace("auth:process.env.PRIVATE_SETTING",'url:"invalid.example"'));
  await check(main.replace("auth:process.env.PRIVATE_SETTING","Client:Other"));
  await check(main.replace("@demo/nest-grpc","@another/nest-grpc"));
  await check(main.replace("enabled && {auth:process.env.PRIVATE_SETTING}","unknownOptions"));
});

test("a conflicting Nest gRPC client registration prevents even a unique automatic match",async()=>{
  const root=await cross();
  const file=resolve(root,"app/apps/web/src/main.ts");
  const initial=await readFile(file,"utf8");
  const registration='ClientsModule.register([{name:"books.v1",transport:Transport.GRPC,options:{package:"books.v1",url:process.env.BOOKS_ENDPOINT}}])';
  for(const entry of [registration.replace('package:"books.v1"','package:"unrelated"'),registration+","+registration]){
    await writeFile(file,'import {ClientsModule,Transport} from "@nestjs/microservices";'+
      initial.replace('@Module({controllers:',"@Module({imports:["+entry+"],controllers:"));
    const [link]=(await discover(root)).graph.workspace.links;
    assert.equal(link.reason,"client_registration_conflict");
    assert.equal(link.handler,undefined);
  }
});

test("Nest async client options must agree with the local gRPC package before inferring a handler",async()=>{
  const root=await cross();
  const file=resolve(root,"app/apps/web/src/main.ts");
  const initial=await readFile(file,"utf8");
  const body='{transport:Wire.GRPC,options:{package:"books.v1",url:process.env.BOOKS_URL}}';
  const run=async (factory,wrap=false,prelude="")=>{
    const clients='[{name:"books.v1",'+factory+'}]';
    const reg="Rpc.registerAsync("+(wrap?"{clients:"+clients+"}":clients)+")";
    await writeFile(file,'import {ClientsModule as Rpc, Transport as Wire} from "@nestjs/microservices";\n'+prelude+
      'const PKG="books.v1";const defaults='+body+';const opts=defaults.options;\n'+
      initial.replace('@Module({controllers:',"@Module({imports:["+reg+"],controllers:"));
    const {graph}=await discover(root);
    const [link]=graph.workspace.links;
    assert.equal(graph.edges.some(e=>e.type==="calls" && e.from===link.caller &&
      e.to.endsWith("BooksController.list")),link.status==="linked");
    return link;
  };
  const bad=await run('useFactory:async()=>('+body.replace("books.v1","other.v1")+')');
  assert.equal(bad.status,"unresolved");
  assert.equal(bad.reason,"client_registration_conflict");
  assert.equal(bad.handler,undefined);
  assert.deepEqual(bad.grpcClients[0].variables,["BOOKS_URL"]);
  for(const factory of [
    'useFactory:()=>enabled ? '+body+' : other',
    'useFactory:()=>{if(enabled)return other;return '+body+'}',
    'useFactory:()=>('+body.replace("Wire.GRPC","Wire.TCP")+')',
    'useFactory:()=>('+body.replace('"books.v1"',"settings.package")+')',
    'useFactory:(defaults)=>defaults',
    'useFactory:(opts)=>({transport:Wire.GRPC,options:opts})',
    'useFactory:(PKG)=>('+body.replace('"books.v1"',"PKG")+')',
    'useClass:OptionsFactory',
  ]){
    const link=await run(factory);
    assert.equal(link.status,"unresolved",factory);
    assert.equal(link.reason,"client_registration_unverified");
    assert.equal(link.handler,undefined);
  }
  const ok=await run('useFactory:async()=>{return '+body+'}',true);
  assert.equal(ok.handler,"app::method:BooksController.list");
  assert.deepEqual(ok.grpcClients[0].variables,["BOOKS_URL"]);
  const configured=await run('useFactory:(cfg)=>('+body.replace("process.env.BOOKS_URL",'cfg.get("BOOKS_HOST")')+')');
  assert.equal(configured.handler,ok.handler);
  assert.deepEqual(configured.grpcClients[0].variables,["BOOKS_HOST"]);

  await writeFile(resolve(root,"app/apps/web/src/client.ts"),
    'import {Transport as Wire} from "@nestjs/microservices";\n'+
    'export async function make(cfg){return '+body.replace("process.env.BOOKS_URL",'cfg.getOrThrow("BOOKS_URL")')+'}\n'+
    'export class OptionsFactory {createClientOptions(){return '+body+'}}');
  const imports='import {make as makeOptions,OptionsFactory as Options} from "./client";\n';
  for(const factory of ["useFactory:makeOptions","useClass:Options"]){
    const link=await run(factory,true,imports);
    assert.equal(link.handler,ok.handler,factory);
    assert.deepEqual(link.grpcClients[0].variables,["BOOKS_URL"]);
    assert.match(link.grpcClients[0].file,/client\.ts$/);
  }
  const conflict=await run("useClass:Other",true,
    'class Other {createClientOptions(){return '+body.replace("books.v1","other.v1")+'}}');
  assert.equal(conflict.reason,"client_registration_conflict");
  for(const [factory,prelude] of [
    ["useExisting:Options",imports],
    ["useFactory:makeOptions,useClass:Options",imports],
    ["useClass:Options",imports.replace("import {","import type {")],
    ["useFactory:makeOptions",imports.replace("import {","import type {")],
    ["useClass:Options",'class Options {createClientOptions(){if (flag) return other;return '+body+'}}'],
    ["useFactory:makeOptions",'function* makeOptions(){return '+body+'}'],
  ]){
    const link=await run(factory,true,prelude);
    assert.equal(link.reason,"client_registration_unverified",factory);
    assert.equal(link.handler,undefined);
  }
});
