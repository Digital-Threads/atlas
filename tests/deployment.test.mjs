import test from "node:test";
import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {linkSetup} from "./fixtures/link-setup.mjs";
import {serviceHttp} from "./fixtures/service-http.mjs";
import {scanWorkspace} from "../dist/index.js";
import {cross,discover} from "./fixtures/cross-stack.mjs";

test("deployment hints use only scanned address keys and recheck project selection on cache hits",async()=>{
  const {root,run,members}=await linkSetup();
  const dir=resolve(root,"sender/.helm");
  await mkdir(dir);
  const path=resolve(dir,"values.yaml");
  const settings="envs:\n  ORDER_URL:\n    _default: http://orders:3200\n    production: http://orders:3200\n  SECRET: SHOULD_STAY_PRIVATE\n";
  await writeFile(path,settings);
  await writeFile(resolve(dir,"secret-values.yaml"),"envs:\n  ORDER_URL: other\n");
  const call=async (projects,opts)=>{
    const {graph,outputPath}=await run(projects,opts);
    const link=graph.workspace.links.find(l=>l.client==="env:ORDER_URL");
    assert.equal(link.status,"unresolved");
    assert.equal(link.handler,undefined);
    assert.equal(link.destination,undefined);
    for(const file of ["graph.json","viewer/flow-data.js","viewer/catalog-data.js","report.md"])
      assert.doesNotMatch(await readFile(resolve(outputPath,file),"utf8"),/SHOULD_STAY_PRIVATE|http:\/\/orders:3200|private\.example\.org/);
    return link.review.deployment;
  };
  const first=await call();
  assert.equal(first.state,"candidate");
  assert.equal(first.project,"orders");
  assert.deepEqual(first.sites,[{file:"sender/.helm/values.yaml",startLine:2}]);
  assert.equal((await call(members.filter(p=>p.id!=="orders"))).state,"outside");
  assert.equal((await call()).project,"orders");
  await writeFile(path,settings.replace("production: http://orders:3200","production: http://other:3200"));
  assert.equal((await call()).state,"uncertain");
  await writeFile(path,"envs:\n  ORDER_URL: https://private.example.org/\n");
  assert.equal((await call()).state,"uncertain");
  assert.equal(await call(undefined,{ignore:[".helm/values.yaml"]}),undefined);
});

test("a sole deployment name without application source cannot resolve an RPC",async()=>{
  const root=await cross();
  const file=resolve(root,"app/apps/web/src/main.ts");
  const src=await readFile(file,"utf8");
  const reg='ClientsModule.register([{name:"books.v1",transport:Transport.GRPC,options:{package:"books.v1",url:process.env.BOOKS_URL}}])';
  await writeFile(file,'import {ClientsModule,Transport} from "@nestjs/microservices";'+src.replace("@Module({controllers:","@Module({imports:["+reg+"],controllers:"));
  await writeFile(resolve(root,"app/apps/library/src/main.ts"),"");
  const folder=resolve(root,"app/k8s/web");
  await mkdir(folder,{recursive:true});
  await writeFile(resolve(folder,"values-prod.yaml"),"env:\n  BOOKS_URL: contracts:5000\n");
  const other=resolve(root,"app/k8s/library");
  await mkdir(other,{recursive:true});
  await writeFile(resolve(other,"values.yaml"),"env:\n  BOOKS_URL: unrelated:5000\n");
  const [link]=(await discover(root)).graph.workspace.links;
  assert.equal(link.review.deployment.state,"no_source");
  assert.equal(link.review.deployment.project,"contracts");
  assert.equal(link.handler,undefined);
});

test("Payload routes suggested by deployment settings remain separate from explicit bindings",async()=>{
  const {root,workspace,manifest,save}=await serviceHttp();
  manifest.bindings=manifest.bindings.filter(b=>b.client!=="env:CONTENT");
  await save();
  const file=resolve(root,"sender/src/main.ts");
  await writeFile(file,(await readFile(file,"utf8")).replace("process.env.CONTENT","process.env.CONTENT_URL"));
  const dir=resolve(root,"sender/deploy");
  await mkdir(dir);
  await writeFile(resolve(dir,"values.yaml"),"env:\n  CONTENT_URL: http://content:3000\n");
  const links=(await scanWorkspace({workspace})).graph.workspace.links;
  const call=links.find(l=>l.client==="env:CONTENT_URL");
  assert.equal(call.review.deployment.collection.slug,"posts");
  assert.match(call.review.deployment.collection.schema.file,/^content\//);
  assert.equal(call.destination,undefined);
  assert.equal(call.handler,undefined);
  assert.equal(call.status,"unresolved");
});
