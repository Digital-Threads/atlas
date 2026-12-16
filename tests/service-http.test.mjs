import test from "node:test";
import assert from "node:assert/strict";
import {readFile,writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {checkWorkspace,GraphQuery,buildCatalog,getImpact,indexCatalog,scanWorkspace} from "../dist/index.js";
import {serviceHttp} from "./fixtures/service-http.mjs";

test("MS04 · complete address, added suffix, wrapper, external domain and collection registration",async()=>{
  const {root,workspace,manifest,save}=await serviceHttp();
  const scan=async()=>{await save();return (await scanWorkspace({workspace})).graph;};
  const graph=await scan();
  const links=graph.workspace.links;
  assert.equal(links.length,5);
  const matched=links.find(l=>l.transportSite);
  assert.equal(matched.operation,"POST /v1/import/ready");
  assert.equal(matched.status,"linked");
  assert.equal(matched.site.startLine,7);
  assert.equal(matched.transportSite.startLine,11);
  assert.equal(matched.transportMethod,"sender::method:SenderController.send");
  assert.equal(matched.handler,"backend::method:ReceiverController.complete");
  const query=new GraphQuery(graph);
  for(const [a,b,direction] of [[matched.caller,matched.handler,"outgoing"],[matched.handler,matched.caller,"incoming"]]){
    const result=query.explainPath(a,b,{direction,categories:["calls"]});
    assert.equal(result.status,"found");
    assert.deepEqual(result.edges.map(e=>e.type),["calls"]);
  }
  assert.ok(getImpact(indexCatalog(buildCatalog(graph)),matched.handler).paths.some(p=>p.source.id===matched.caller));
  const extra=links.find(l=>l.addressPath?.suffix);
  assert.equal(extra.status,"incompatible");
  assert.equal(extra.reason,"address_conflict");
  assert.equal(extra.addressConflict.operation,matched.operation);
  assert.equal(extra.addressConflict.handler,matched.handler);
  assert.equal(extra.addressConflict.site.startLine,matched.server.startLine);
  assert.equal(extra.handler,undefined);
  assert.equal(extra.entry,undefined);
  assert.ok(!graph.edges.some(e=>e.type==="calls" && e.from===extra.caller && e.to===matched.handler));
  assert.equal(extra.addressPath.path,"/v1/import/ready/extra");
  assert.equal(links.find(l=>l.client==="logs.invalid").status,"external");
  assert.equal(links.find(l=>l.caller.endsWith(".dynamic")).reason,"dynamic_path");
  const cms=links.find(l=>l.client==="env:CONTENT");
  assert.equal(cms.reason,"collection_registration");
  assert.equal(cms.collection.slug,"posts");
  assert.equal(cms.collection.registration.startLine,3);
  assert.equal(cms.collection.route.startLine,3);
  assert.equal(cms.collection.schema.file,"content/src/collections/Posts.ts");
  assert.equal(cms.handler,undefined);
  assert.equal(links.filter(l=>l.handler).length,1);
  manifest.environment="remote";
  const unbound=(await scan()).workspace.links;
  assert.ok(unbound.every(l=>!l.handler && !l.collection && l.status==="unresolved"));
  manifest.environment="local";
  delete manifest.bindings[0].basePath;
  assert.equal((await scan()).workspace.links.find(l=>l.transportSite).reason,"dynamic_path");
  await writeFile(resolve(root,"content/src/collections/Posts.ts"),'export const Posts={slug:"articles"};');
  assert.equal((await scan()).workspace.links.find(l=>l.id===cms.id).reason,"missing_handler");
  manifest.bindings[0].basePath="/path?token=test";
  await save();
  assert.equal((await checkWorkspace(workspace)).status,"invalid");
  manifest.bindings[0].basePath="/v1";
  manifest.bindings[0].client="host.invalid";
  await save();
  assert.equal((await checkWorkspace(workspace)).status,"invalid");
});

test("MS04 · symbolic Kafka prefixes require an explicit scope and a verified expression on both sides",async()=>{
  const {messaging}=await import("./fixtures/channels.mjs");
  const {readFile}=await import("node:fs/promises");
  const {workspace,manifest,dir}=await messaging();
  const config=manifest.channels[0];
  const run=async()=>{
    await writeFile(workspace,JSON.stringify(manifest));
    const {graph}=await scanWorkspace({workspace});
    return graph.workspace.links.filter(l=>l.protocol==="kafka");
  };
  const helper=`export function topicPrefix() {
    const value=process.env.EVENT_PREFIX || "";
    if(!value || value==="false"){return "";}
    return value;
  }`;
  for(const member of ["cms","events"]){
    const src=resolve(dir,member,"src");
    const text=await readFile(resolve(src,"main.ts"),"utf8");
    await writeFile(resolve(src,"prefix.ts"),helper);
    await writeFile(resolve(src,"topic.ts"),'import {topicPrefix} from "./prefix"; const prefix=topicPrefix(); export const created=prefix+"page.created";');
    await writeFile(resolve(src,"main.ts"),'import {created} from "./topic";\n'+text.replaceAll('"page.created"',"created"));
  }
  assert.equal((await run()).length,0);
  config.prefixVariable="EVENT_PREFIX";
  config.prefix="";
  const matches=await run();
  assert.equal(matches.length,2);
  assert.ok(matches.every(l=>l.status==="linked" && l.channel.prefixVariable==="EVENT_PREFIX"));
  config.subscribers[0].prefix="stage.";
  assert.equal((await run()).find(l=>l.channel.group==="mail").reason,"channel_scope");
  delete config.subscribers[0].prefix;
  for(const altered of [helper.replace("EVENT_PREFIX","OTHER_PREFIX"),helper.replace("return value;","return value.toUpperCase();")]){
    await writeFile(resolve(dir,"events/src/prefix.ts"),altered);
    const blocked=await run();
    assert.equal(blocked.length,2);
    assert.ok(blocked.every(l=>!l.handler));
  }
});
test("CL18 · shared external hosts are opt-in, environment scoped and cannot override a local client",async()=>{
  const {root,workspace,manifest,save}=await serviceHttp();
  const file=resolve(root,"sender/src/shared.ts");
  await writeFile(file,'import {Injectable} from "@nestjs/common"; @Injectable() export class Shared { notify(token:string){ return fetch(`https://logs.invalid/${token}`); } }');
  const existing=manifest.bindings.pop();
  const check=async rule=>{
    manifest.bindings[2]=rule;
    await save();
    return (await checkWorkspace(workspace)).status;
  };
  const shared={...existing,from:"sender/*"};
  for(const invalid of [
    {...shared,client:"config:events.callback"}, {...shared,client:"logs"},
    {...shared,protocol:"grpc"}, {...shared,external:undefined,target:"content/main"},
    {...shared,protocol:"graphql",path:"/graphql"},
  ]) assert.equal(await check(invalid),"invalid");
  manifest.bindings[3]=existing;
  assert.equal(await check(shared),"invalid");
  manifest.bindings.pop();
  assert.notEqual(await check(shared),"invalid");
  const read=async()=>{
    await save();
    return (await scanWorkspace({workspace})).graph.workspace.links.filter(l=>l.client==="logs.invalid");
  };
  const result=await read();
  assert.equal(result.length,2);
  assert.ok(result.every(l=>l.externalScope==="sender/*" && l.status==="external" && l.dynamicPath && !l.handler));
  manifest.environment="other";
  assert.ok((await read()).every(l=>l.status==="unresolved" && l.reason==="dynamic_path"));
});

test("CL18 · compare only an exact unique base in the same receiver, prefer the effective path",async()=>{
  const {root,workspace}=await serviceHttp();
  const register=async(name,body)=>writeFile(file,(await readFile(file,"utf8")).replace("controllers:[","controllers:["+name+",")+body);
  const file=resolve(root,"backend/apps/worker/src/main.ts");
  const read=async()=>(await scanWorkspace({workspace})).graph.workspace.links.find(l=>l.addressPath?.suffix);
  await register('Other','\n@Controller("import") class Other { @Post("ready") duplicate(){} }');
  const duplicate=await read();
  assert.equal(duplicate.reason,"missing_handler");
  assert.ok(!duplicate.addressConflict);
  await register('Actual','\n@Controller("import") class Actual { @Post("ready/extra") accept(){} }');
  const actual=await read();
  assert.equal(actual.status,"linked");
  assert.equal(actual.handler,"backend::method:Actual.accept");
  assert.ok(!actual.addressConflict);
});
