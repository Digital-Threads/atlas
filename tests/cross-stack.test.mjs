import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,writeFile,symlink,mkdir,readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {tmpdir} from "node:os";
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
  const temp=await mkdtemp(resolve(tmpdir(),"atlas-linked-contract-"));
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
