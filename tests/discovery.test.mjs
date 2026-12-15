import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { discoverProjects } from "../dist/index.js";
import { scanSource, writeSources } from "./fixtures/scan-source.mjs";

function scan(cwd,...args) {
  return spawnSync(process.execPath,[resolve(import.meta.dirname,"../dist/cli/index.js"),"scan",...args],
    {cwd,env:{...process.env,LC_ALL:"en_US.UTF-8"},encoding:"utf8",timeout:30000});
}

test("plain scan lists every independent root and requires a selection before indexing",async()=>{
  const root=await mkdtemp(resolve(tmpdir(),"atlas-many-"));
  for(const folder of ["a","b","c","d","e","f","f/packages/internal","team/g","node_modules/dep",".hidden","private","_secrets","report","ignored"]) {
    await writeSources(resolve(root,folder),{"src/value.ts":"export const value=1;"});
  }
  await mkdir(resolve(root,"notes"));
  await writeFile(resolve(root,"notes/readme.md"),"Docs");
  await mkdir(resolve(root,"scripts"));
  await writeFile(resolve(root,"scripts/worker.ts"),"export {};");
  await writeFile(resolve(root,".gitignore"),"private/\na/src/value.ts\n");
  await writeFile(resolve(root,"team/.gitignore"),"g/src/value.ts\n");
  if(process.platform!=="win32")await symlink(resolve(root,"a"),resolve(root,"copy"),"dir");
  const flags=["--output","report","--ignore","ignored/"];
  const found=await discoverProjects(root,["ignored/"],"report");
  assert.deepEqual(found.map(p=>p.path),["a","b","c","d","e","f","scripts","team/g"]);
  const prompt=scan(root,...flags);
  assert.equal(prompt.status,1);
  assert.match(prompt.stdout,/8\. team\/g/);
  assert.match(prompt.stdout,/No project markers.*notes/);
  assert.match(prompt.stderr,/--all/);
  assert.equal(scan(root,...flags,"--projects","1,9").status,1);
  assert.equal(scan(root,...flags,"--projects","1","--all").status,1);
  const report=()=>readFile(resolve(root,"report/graph.json"),"utf8").then(JSON.parse);
  await assert.rejects(report(),{code:"ENOENT"});
  const subset=scan(root,...flags,"--projects","1,3-5,c");
  assert.equal(subset.status,0,subset.stderr);
  const selected=await report();
  assert.deepEqual(selected.workspace.projects.map(p=>p.id),["a","c","d","e"]);
  assert.equal(selected.workspace.discovered,8);
  assert.ok(!selected.nodes.some(n=>n.file?.startsWith("b/") || n.file==="a/src/value.ts"));
  const all=scan(root,...flags,"--all");
  assert.equal(all.status,0,all.stderr);
  const graph=await report();
  assert.deepEqual(graph.workspace.projects.map(p=>p.id),found.map(p=>p.id));
  assert.ok(!graph.nodes.some(n=>n.file===found.at(-1).id+"/src/value.ts"));
  const single=scan(root,"--single","--ignore","report/");
  assert.equal(single.status,0,single.stderr);
  assert.equal(JSON.parse(await readFile(resolve(root,".atlas/graph.json"),"utf8")).workspace,undefined);
  await writeFile(resolve(root,"atlas.workspace.yaml"),JSON.stringify({
    version:1,id:"subset",environment:"local",projects:[{id:"only",path:"./a"}],
  }));
  const explicit=scan(root,"--workspace","atlas.workspace.yaml");
  assert.equal(explicit.status,0,explicit.stderr);
  const manifest=JSON.parse(await readFile(resolve(root,".atlas/workspaces/subset/graph.json"),"utf8"));
  assert.deepEqual(manifest.workspace.projects.map(p=>p.id),["only"]);
  assert.deepEqual(await discoverProjects(resolve(root,"f")),[]);
});

test("Nest application scopes follow spread module lists and disambiguate re-exports from another project folder",async()=>{
  const {graph}=await scanSource({
    "tsconfig.json":JSON.stringify({compilerOptions:{baseUrl:".",paths:{"@common":["libs/common"]}}}),
    "apps/api/main.ts":`import { features } from "./features";
      @Module({imports:[...features]}) class ApiModule {}
      const app=NestFactory.create(ApiModule);`,
    "apps/api/features.ts":`import { SharedModule } from "./shared";
      export const features=[SharedModule] as const;`,
    "apps/api/shared.ts":`import { Module, Controller, Get } from "@nestjs/common";
      @Controller("store") class StoreController { @Get("items") getItems() {} }
      @Module({controllers:[StoreController]}) export class SharedModule {}`,
    "apps/worker/main.ts":`import { SharedModule } from "@common";
      @Module({imports:[SharedModule.forRoot()]}) class WorkerModule {}
      const app=NestFactory.create(WorkerModule);`,
    "libs/common/index.ts":'export {SharedModule} from "./shared";',
    "libs/common/shared.ts":'@Module({}) export class SharedModule { static forRoot(){} }',
  });
  const routes=graph.nodes.filter(n=>n.type==="route");
  assert.deepEqual(routes.map(n=>n.metadata.app?.name),["api"]);
  assert.ok(graph.edges.some(e=>e.from==="module:WorkerModule" && e.to==="module:SharedModule@libs/common/shared.ts"));
  assert.ok(!graph.nodes.some(n=>n.id==="module:Modules"));
});

test("conditional module members are possible registrations without unconditional app ownership",async()=>{
  const {graph}=await scanSource({"src/main.ts":`
    @Controller("orders") class PublicController { @Get() list(){} }
    @Controller() class Worker { @EventPattern("placed") handle(){} }
    @Controller() class Backup {}
    const workers = [Worker] as const;
    const maybe = process.env.WORKER ? workers : [Backup];
    @Module({controllers:[PublicController, ...maybe]}) class OrdersModule {}
    const app=NestFactory.create(OrdersModule);
  `});
  const links=graph.edges.filter(e=>e.from==="module:OrdersModule");
  assert.deepEqual(links.filter(e=>e.type==="contains").map(e=>e.to),["controller:PublicController"]);
  const conditional=links.filter(e=>e.type==="references" && e.metadata.conditional);
  assert.deepEqual(conditional.map(e=>e.to).sort(),["controller:Backup","controller:Worker"]);
  assert.ok(conditional.every(e=>e.metadata.evidence.startLine>0));
});
