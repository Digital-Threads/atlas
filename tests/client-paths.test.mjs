import test from "node:test";
import assert from "node:assert/strict";
import {scanSource} from "./fixtures/scan-source.mjs";
import {buildRequestIndex,clientDeclarations,clientMatches,clientPaths,clientCallers,matchingContracts} from "../dist/index.js";

test("Client paths use actual JSX calls, aliases and re-exports, scoped GraphQL documents and safe HTTP addresses",async()=>{
  const {graph}=await scanSource({
    "web/tsconfig.json":JSON.stringify({compilerOptions:{paths:{"@/*":["src/*"]}}}),
    "web/src/Page.tsx":'import {Feed as View,Unused} from "@/widgets"; export default function HomePage(){ return <View title="Inbox"/> }',
    "web/src/widgets/index.ts":'export {List as Feed,Unused} from "./feed"; export * from "./index";',
    "web/src/widgets/feed.jsx":'import {useRows} from "../use";export const List=()=>{useRows();return <div>Messages</div>};export const Unused=()=>fetch("/extra");',
    "web/src/use.ts":'import {useInboxQuery as load} from "@/graphql/generated";export const useRows=()=>{load();return api.useQuery("get","/inbox?token=client-secret")}',
    "web/src/docs.graphql":"query inbox { renamed: messages { id } }",
    "admin/tsconfig.json":"{}",
    "admin/docs.gql":"query inbox { privateMessages { id } }",
    "web/src/server.ts":'export function server(){app.get("/not-a-request",callback)}',
    "web/src/Sensitive.tsx":'export function Skip(){fetch("https://secret-host/private");fetch("/unknown",{method:verb});return <div/>}',
    "web/src/route.test.tsx":'export function Fake(){fetch("/fake")}',
  });
  const index=buildRequestIndex(graph);
  const c=index.clients[0];
  const start=c.units.findIndex(u=>u.name==="HomePage");
  assert.ok(c.units[start].terms.includes("Inbox"));
  const paths=clientPaths(c,start);
  assert.deepEqual(paths.map(p=>p.request.label),["GET /inbox","Query messages"]);
  assert.deepEqual(paths[0].steps.map(s=>s.unit.name),["HomePage","List","useRows"]);
  assert.equal(paths[1].request.document.file,"web/src/docs.graphql");
  assert.doesNotMatch(JSON.stringify(c),/secret|unknown|privateMessages|not-a-request|fake/);
  const routes=["GET /public/inbox","POST /inbox","GET /something/:id","GET /public/inbox-old","GET /public/inbox"].map((label,id)=>({id:String(id),label,type:"route"}));
  assert.deepEqual(clientMatches(paths[0].request,routes).map(c=>c.route.id),["0","4"]);
  assert.equal(clientCallers(index.clients,[{id:"g",label:"Query messages"}]).length,1);
});

test("Client graph terminates on cycles, templates preserve params and fetch verbs, GraphQL aliases use fields",async()=>{
  const {graph}=await scanSource({
    "Page.tsx":'const doc=gql\x60query Books { list: books { id } }\x60;export function Library(){getBooks();useQuery(doc);return <p>Books</p>} function getBooks(){Library();fetch(\x60/books/\x24{id}?lang=en\x60,{method:"DELETE"})}',
  });
  const c=buildRequestIndex(graph).clients[0];
  const paths=clientPaths(c,c.units.findIndex(u=>u.name==="Library"));
  assert.deepEqual(paths.map(p=>p.request.label),["Query books","DELETE /books/:param"]);
  assert.equal(clientMatches(paths[1].request,[{type:"route",id:"a",label:"DELETE /books/:id"}])[0].match,"parameter");
});

test("Branch evidence, role and state hints refer to existing source lines. Shared contracts preserve unresolved status",async()=>{
  const {graph}=await scanSource({
    "orders.controller.ts":'import {Controller,Get,Roles} from "@nestjs/common";\n@Controller("orders") export class OrdersController {\n@Get() @Roles(Role.ADMIN)\nlist(){\n if(this.enabled){\n return this.isAdmin ? this.service.list() : [];\n }else{\n throw new Error();\n }\n}\n}',
    "contracts.proto":'syntax = "proto3"; package shop.v1; service Books { rpc GetBook (Req) returns (Res); }',
  });
  const index=buildRequestIndex(graph);
  const rules=index.methods["method:OrdersController.list"].rules;
  assert.ok(rules.some(r=>r.kind==="access" && r.line[0]===3));
  assert.ok(rules.some(r=>r.kind==="state" && r.line[0]===5));
  assert.deepEqual(rules.find(r=>r.kind==="branch"),{kind:"branch",line:[5,5],yes:[6,6],no:[8,8]});
  assert.ok(rules.some(r=>r.kind==="branch" && r.line[0]===6));
  const link={protocol:"grpc",operation:"Books.getBook",status:"unresolved"};
  assert.equal(matchingContracts(index,link)[0].name,"shop.v1.Books.GetBook");
  assert.deepEqual(matchingContracts(index,{...link,operation:"Other.getBook"}),[]);
  assert.equal(link.status,"unresolved");
});

test("Only explicit field names at each ORM call site are collected, criteria and changes stay separate",async()=>{
  const {graph}=await scanSource({"src/main.ts":'@Entity("orders") class Order {}\n@Controller("orders") class OrdersController {\nconstructor(@InjectRepository(Order) private readonly repo:Repository<Order>){}\n@Get() run(){this.repo.findOne({where:{id:123},select:{name:true,token:false}});this.repo.update({id:42},{status:next});this.repo.update({ref:x},{name:title})}}'});
  const index=buildRequestIndex(graph);
  const fields=index.methods["method:OrdersController.run"].actions.map(a=>a.site.fields);
  assert.deepEqual(fields,[{where:["id"],select:["name"]},{where:["id"],data:["status"]},{where:["ref"],data:["name"]}]);
});

test("Shadowed component parameters do not connect unrelated requests",async()=>{
  const {graph}=await scanSource({"src/main.tsx":'function Pane(){fetch("/admin");return <p/>}export function Page({Pane}){return <Pane/>}'});
  const c=buildRequestIndex(graph).clients[0];
  assert.deepEqual(c.units.map(u=>u.name),["Pane"]);
});

test("Only a unique, explicitly exported class binding can satisfy a port across a direct Nest import",async()=>{
  async function check(imports,exposed="Port",local=""){
    const {graph}=await scanSource({"src/main.ts":'export abstract class Port { abstract lookup():string }\n@Injectable() class Reader {lookup(){return "done"}}\n@Injectable() class Backup {lookup(){return "fallback"}}\n@Module({providers:[{provide:Port,useClass:Reader}],exports:['+exposed+']}) class StorageModule{}\n@Module({providers:[{provide:Port,useClass:Backup}],exports:[Port]}) class SecondaryModule{}\n@Controller("catalog") class CatalogController {constructor(@Inject(Port) private readonly reader:Port){} @Get() run(){return this.reader.lookup()}}\n@Module({imports:['+imports+'],controllers:[CatalogController],providers:['+local+']}) class CatalogModule{}'});
    return buildRequestIndex(graph).methods["method:CatalogController.run"].actions[0];
  }
  assert.equal((await check("StorageModule")).label,"Reader.lookup");
  assert.equal((await check("StorageModule","")).gap.kind,"abstract");
  assert.equal((await check("StorageModule,SecondaryModule")).gap.kind,"ambiguous");
  assert.equal((await check("StorageModule","Port","{provide:Port,useClass:Backup}")).label,"Backup.lookup");
});

test("Static segments outrank wildcards without hiding possible handlers or collapsing equal paths",()=>{
  const routes=["GET /shop/items/:id","GET /shop/items/count","GET /other/items/count","GET /other/:group/:id"].map((label,id)=>({type:"route",id:String(id),label}));
  const matches=clientMatches({source:"http",label:"GET /items/count"},routes);
  assert.deepEqual(matches.map(c=>c.route.id),["1","2","0"]);
  assert.equal(matches[0].rank,matches[1].rank);
  assert.ok(matches[2].rank>matches[0].rank);
  assert.deepEqual(clientMatches({source:"http",label:"GET /{id}"},routes),[]);
  assert.deepEqual(clientMatches({source:"http",label:"GET /api/books"},[
    {type:"route",id:"wildcard",label:"GET /{guide}/{page}"}]),[]);
  assert.deepEqual(clientMatches({source:"http",label:"GET /items/{sku}"},routes).map(c=>c.route.id),["0"]);
});

test("OpenAPI path declarations never turn into handlers or leak origins, options, queries or remote refs",async()=>{
  const {graph}=await scanSource({
    "docs/main.yml":'openapi: 3.1.0\nservers:\n  - url: /store/v2\n  - url: https://secret.invalid\npaths:\n  /items/{id}:\n    get:\n      $ref: https://secret.invalid/detail\n    post:\n      servers: [{url: /other}]\n  /private?key=secret:\n    get: {}\n',
    "other.json":JSON.stringify({openapi:"3.0.1",paths:{"/reports":{get:{}}}}),
    "bad.yaml":'openapi: 3.1.0\npaths: [',
    "unrelated.yaml":'paths:\n  /fake:\n    get: {}',
  });
  const index=buildRequestIndex(graph);
  assert.equal(index.routes.length,0);
  assert.equal(index.apiDeclarations.length,3);
  assert.doesNotMatch(JSON.stringify(index.apiDeclarations),/secret|fake/);
  const match=label=>clientDeclarations({label,source:"http"},index.apiDeclarations);
  assert.deepEqual(match("GET /store/v2/items/:param").map(d=>d.file),["docs/main.yml"]);
  assert.equal(match("POST /store/v2/items/5").length,0);
  assert.equal(match("POST /other/items/5").length,1);
  assert.equal(match("GET /items/{sku}").length,1);
  assert.equal(match("GET /reports").length,1);
});

test("Client schemas preserve field case, distinguish optional never verbs and list local coordinates",async()=>{
  const {graph}=await scanSource({
    "src/Page.tsx":'import {useGetUrlQuery} from "./generated";export function Page(){useGetUrlQuery();return <div/>}',
    "src/op.graphql":"query GetURL { websiteURL }",
    "src/schema.gql":"schema {query:Root} type Root {\n websiteURL: String! \n} type Query { wrong: String }",
    "src/schema.ts":'export interface paths {"/books/{id}":{get?: never;\npost: operations["postBook"]; delete?: operations["maybeDelete"]}}',
  });
  const index=buildRequestIndex(graph);
  const req=index.clients[0].units[0].requests[0];
  assert.equal(req.label,"Query websiteURL");
  assert.equal(req.source,"document");
  assert.equal(clientDeclarations(req,index.apiDeclarations)[0].line,2);
  assert.deepEqual(index.apiDeclarations.map(d=>d.label).sort(),["POST /books/{id}","Query websiteURL"]);
  const routes=["GET /v2/books/:slug","GET /store/books/:id"].map((label,id)=>({type:"route",id:String(id),label}));
  const request={source:"http",label:"GET /books/{id}"};
  const matches=clientMatches(request,routes,clientDeclarations(request,[{kind:"openapi",label:"GET /books/{id}",bases:["/store"]}]));
  assert.deepEqual(matches.map(c=>c.route.id),["1","0"]);
  assert.ok(matches[0].documented);
});
test("HTTP factory names come from a preceding lexical binding and exclude its options",async()=>{
  const {graph}=await scanSource({
    "src/Page.tsx":'function Page(){const api=useShopClient("secret-tenant");api.useQuery("get","/orders");function nested(api){api.get("/other")}return <p/>}',
  });
  const requests=buildRequestIndex(graph).clients[0].units[0].requests;
  assert.deepEqual(requests[0].factory,{name:"useShopClient",line:1});
  assert.equal(requests[1].factory,undefined);
  assert.doesNotMatch(JSON.stringify(requests),/secret-tenant/);
});

test("Trace a visible button through a wrapper that renders its argument, skip ignored and shadowed arguments",async()=>{
  const {graph}=await scanSource({
    "src/wrap.tsx":"export function wrap(View){return props=><div><View {...props}/></div>} export function skip(View){return props=><div/>} export function shadow(View){return View=><View/>}",
    "src/actions.tsx":'import {wrap,skip,shadow} from "./wrap";function Confirm(){fetch("/orders",{method:"POST"});return <div/>} const Wrapped=wrap(Confirm);export {Wrapped as Dialog}; export const Unused=skip(Confirm);export const Shadowed=shadow(Confirm);',
    "src/Page.tsx":'import {Dialog} from "./actions";export function Order(){return <button>Submit order<Dialog/></button>}',
  });
  const c=buildRequestIndex(graph).clients[0];
  const start=c.units.findIndex(u=>u.terms.includes("Submit order"));
  const [path]=clientPaths(c,start);
  assert.equal(path.request.label,"POST /orders");
  assert.deepEqual(path.steps.map(s=>s.unit.name),["Order","Wrapped","Confirm"]);
  assert.ok(!c.units.some(u=>["Unused","Shadowed"].includes(u.name)));
});

test("Multiline conditions retain the guard location as well as the actual expression",async()=>{
  const {graph}=await scanSource({
    "src/handler.ts":'@Controller("list") class Orders { @Get() run(){\n if(\n this.enabled &&\n this.allowed\n ) return this.fetchOrders();\n } fetchOrders(){return []} }',
  });
  const method=buildRequestIndex(graph).methods["method:Orders.run"];
  const rule=method.rules.find(r=>r.kind==="branch");
  assert.deepEqual(rule.line,[3,4]);
  assert.equal(rule.guardLine,2);
  assert.equal(method.actions[0].site.guards[0].line,rule.guardLine);
});

test("Client package, conditional transport and nearest components survive shared hooks and early exits",async()=>{
  const {clientComponents}=await import("../dist/index.js");
  const {graph}=await scanSource({
    "apps/shop/package.json":'{"name":"shop"}',
    "apps/shop/src/Page.tsx":'import {load} from "./api";export function Orders(){load();return <p/>}export function Page(){return <Orders/>}',
    "apps/shop/src/api.ts":'export function load(flag){if(!flag)return api.get("/old");return http.get("/new")} export const other=flag=>flag?api.get("/a"):api.get("/b")',
  });
  const client=buildRequestIndex(graph).clients[0];
  const unit=client.units.find(u=>u.name==="load");
  assert.equal(unit.scope,"apps/shop");
  assert.deepEqual(clientComponents(client,unit).map(c=>c.name),["Orders"]);
  assert.deepEqual(unit.requests.map(r=>[r.receiver,r.branch.flag,r.branch.truthy]),[["api","flag",false],["http","flag",true]]);
  assert.deepEqual(client.units.find(u=>u.name==="other").requests.map(r=>r.branch.truthy),[true,false]);
});

test("An HTTP-shaped client call can use an Apollo adapter. Match provider, exact method, imported map and scoped document",async()=>{
  const {graph}=await scanSource({
    "shop/package.json":"{}",
    "shop/api/index.ts":'export {useShop} from "./provider"',
    "shop/api/provider.tsx":'import {createApiContext,createMigratedEndpointsMap,useApolloFetchAdapterFn} from "api";import {paths} from "./routes";const ctx=createApiContext();const map=createMigratedEndpointsMap(paths,flags);export const Provider=({children})=>{const fetch=useApolloFetchAdapterFn(map,url);const client=make({fetch});return <ctx.Provider client={client}>{children}</ctx.Provider>};export const useShop=ctx.useApi',
    "shop/api/ssr.ts":'import make from "openapi-fetch";import {createApolloFetchAdapterFn} from "api";import {paths} from "./routes";export function serverApi(){const transport=enabled?createApolloFetchAdapterFn(client,paths,url):undefined;return make({fetch:retry(transport)})}',
    "shop/api/routes.ts":'import {list as adapter} from "./adapter"; export const paths={"/catalog":{get:adapter},"/passthrough":{get:raw}};function raw(req){return fetch(req)}',
    "shop/api/adapter.ts":'import {AllBooksDocument as Books} from "./generated"; const read=client=>client.query({query:Books,variables:{s:"private-data"}}); export const list=(req,client)=>read(client)',
    "shop/api/books.graphql":"query allBooks { displayed: books { id } }",
    "other/package.json":"{}",
    "other/books.graphql":"query allBooks { unrelated { id } }",
    "shop/Page.tsx":'import {useShop} from "./api";import {serverApi} from "./api/ssr";export function Page(){const api=useShop();const otherClient=serverApi();const http=unrelated();api.get("/catalog");api.post("/catalog");api.get("/passthrough");http.get("/catalog");otherClient.get("/catalog");return <p/>}',
  });
  const clients=buildRequestIndex(graph).clients;
  const unit=clients[0].units.find(u=>u.name==="Page");
  assert.deepEqual(unit.requests.map(r=>r.bridges?.[0]?.label),["Query books",undefined,undefined,undefined,"Query books"]);
  const bridge=unit.requests[0].bridges[0];
  assert.equal(bridge.provider.file,"shop/api/provider.tsx");
  assert.equal(bridge.adapter.name,"list");
  assert.equal(bridge.helper.name,"read");
  assert.equal(bridge.document.file,"shop/api/books.graphql");
  assert.doesNotMatch(JSON.stringify(bridge),/private-data|unrelated/);
  const hits=clientCallers(clients,[{id:"f",type:"graphql_operation",label:"Query books"}]);
  assert.equal(hits.length,2);
  assert.equal(hits[0].bridge.label,"Query books");
});

test("Reverse lookup checks competing servers outside the selected entry and retains ties",()=>{
  const routes=["POST /v1/login/start","POST /login/start","POST /login/start"].map((label,i)=>({id:String(i),label,type:"route"}));
  const clients=[{units:[{requests:[{source:"http",label:"POST /login/start"}]}]}];
  const [weak]=clientCallers(clients,routes.slice(0,1),{routes});
  assert.deepEqual(weak.stronger.map(r=>r.id),["1","2"]);
  const [tie]=clientCallers(clients,[routes[1]],{routes});
  assert.equal(tie.ties,2);
  assert.equal(tie.stronger,undefined);
});

test("useClass owns its nested dependencies, but cannot choose between modules or distinct symbol declarations",async()=>{
  async function check(other="",token='import {ORIGIN} from "./token";',binding="useClass:Cached") {
    const {graph}=await scanSource({
      "src/token.ts":'export const ORIGIN=Symbol("origin");',
      "src/cache.ts":token+' export abstract class Port { abstract read():string } @Injectable() export class Cached extends Port {constructor(@Inject(ORIGIN) private readonly inner:Port) {super()} read(){return this.inner.read()} }',
      "src/main.ts":'import {ORIGIN} from "./token";import {Port,Cached} from "./cache"; @Injectable() class Disk { read(){return "done"} } @Controller("catalog") class CatalogController {constructor(private cached:Cached){} @Get() run(){return this.cached.read()}} @Module({controllers:[CatalogController],providers:[{provide:Port,'+binding+'},{provide:ORIGIN,useClass:Disk}]}) class CatalogModule{} '+other});
    return buildRequestIndex(graph).methods["method:Cached.read"].actions[0];
  }
  assert.equal((await check()).label,"Disk.read");
  assert.equal((await check('@Module({providers:[Cached]}) class AnotherModule{}')).gap.kind,"ambiguous");
  assert.equal((await check("",'const ORIGIN=Symbol("origin");')).gap.kind,"binding");
  assert.equal((await check("",undefined,"useExisting:Cached")).gap.kind,"binding");
});

test("Sequelize field evidence follows a single local assignment and immutable row reads only",async()=>{
  const source=[
    'import {Model,Table} from "sequelize-typescript";import {InjectModel} from "@nestjs/sequelize";',
    '@Table({tableName:"orders"}) class Order extends Model<Order>{}',
    '@Controller("orders") class OrdersController {constructor(@InjectModel(Order) private db:typeof Order){}',
    '@Get() async run(flag:boolean){let payload;if(flag) payload={title,createdAt};',
    'await tx(async()=>{if(flag){await this.db.create(payload)}log({payload,field:payload?.title})});',
    'const row=await this.db.findByPk(id);if(row){log(row.title);row.changed();row.other=0; {const row=other;log(row.fake)}}',
    'const {name:alias}=await this.db.findOne();',
    'let mixed={old};if(flag)mixed={next};this.db.create(mixed);',
    'const mutable={old};mutable.key=true;this.db.create(mutable);}}',
  ].join("\n");
  const {graph}=await scanSource({"src/main.ts":source});
  const actions=buildRequestIndex(graph).methods["method:OrdersController.run"].actions;
  assert.deepEqual(actions.map(a=>a.site.fields),[{input:["title","createdAt"]},{result:["title"]},{result:["name"]},undefined,undefined]);
});
