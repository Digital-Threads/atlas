import { testDirectory } from "./temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { buildRequestIndex, discoverProjects, scanWorkspace } from "../dist/index.js";
import { scanSource, writeSources } from "./fixtures/scan-source.mjs";

function scan(cwd,...args) {
  return spawnSync(process.execPath,[resolve(import.meta.dirname,"../dist/cli/index.js"),"scan",...args],
    {cwd,env:{...process.env,LC_ALL:"en_US.UTF-8"},encoding:"utf8",timeout:30000});
}

test("plain scan lists every independent root and requires a selection before indexing",async()=>{
  const root=testDirectory("atlas-many-");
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
  const scope=selected.workspace.discovery;
  assert.deepEqual(scope.unrecognized,["notes"]);
  assert.deepEqual(scope.unselected,["b","f","scripts","team/g"]);
  assert.ok(scope.ignored>=2);
  assert.doesNotMatch(JSON.stringify(scope),/private|_secrets|node_modules/);
  assert.ok(!selected.nodes.some(n=>n.file?.startsWith("b/") || n.file==="a/src/value.ts"));
  const all=scan(root,...flags,"--all");
  assert.equal(all.status,0,all.stderr);
  const graph=await report();
  assert.deepEqual(graph.workspace.projects.map(p=>p.id),found.map(p=>p.id));
  assert.deepEqual(graph.workspace.projects.map(p=>p.directory??p.id),found.map(p=>p.path));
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
  const handler=()=>buildRequestIndex(graph).background.flatMap(r=>r.handlers).find(h=>h.label==="Worker.handle");
  assert.equal(handler().conditionalRegistration,true);
  const site=conditional.find(e=>e.to==="controller:Worker").metadata.evidence;
  assert.deepEqual(handler().registrationSites,[{file:"src/main.ts",line:site.startLine}]);
  // The receiving controller is conditional even when reached through an
  // explicit binding from a different project's request.
  graph.edges.push({id:"remote",from:"method:PublicController.list",to:"method:Worker.handle",type:"calls",
    metadata:{workspaceLink:{status:"linked",protocol:"grpc"},evidence:{file:"src/main.ts",startLine:2}}});
  const remote=()=>buildRequestIndex(graph).methods["method:PublicController.list"].actions[0];
  assert.equal(remote().conditionalRegistration,true);
  assert.deepEqual(remote().registrationSites,handler().registrationSites);
  graph.edges.push({id:"also-registered",from:"module:OrdersModule",to:"controller:Worker",type:"contains"});
  assert.equal(handler().registrationSites,undefined);
  assert.equal(remote().conditionalRegistration,undefined);
  assert.equal(handler().conditionalRegistration,undefined);
});

test("nested ignore rules keep generated test artifacts out of the snapshot without hiding sibling code", async()=>{
  const {graph}=await scanSource({
    ".gitignore":"**/private.ts\n",
    "tests/browser/.gitignore":"/test-results/\n*.tmp.ts\n!kept.tmp.ts\n!private.ts\n",
    "tests/browser/test-results/.playwright-artifacts-0/traces/resources/test.json":"{}",
    "tests/browser/test-results/.last-run.json":"{}",
    "tests/browser/run.tmp.ts":"export const ignored=true",
    "tests/browser/private.ts":"export const excluded=true",
    "tests/browser/kept.tmp.ts":"export const keep=true",
    "tests/browser/nested/test-results/suite.ts":"export const nested=true",
    "tests/integration/test-results/suite.ts":"export const sibling=true",
  });
  assert.deepEqual(graph.nodes.filter(n=>n.type==="file" && n.id.startsWith("file:tests/")).map(n=>n.id).sort(),[
    "file:tests/browser/kept.tmp.ts","file:tests/browser/nested/test-results/suite.ts","file:tests/integration/test-results/suite.ts",
  ]);
});

test("selection accepts an aliased workspace root and rejects redirected project folders",async()=>{
  const temp=testDirectory("atlas-selection-");
  const directory=resolve(temp,"alias");
  const root=resolve(temp,"workspace");
  await writeSources(resolve(root,"inside"),{"src/app.ts":"export const app=1;"});
  await symlink(root,directory,"junction");
  const projects=await discoverProjects(directory);
  const options={directory,projects,discovered:projects.length};
  assert.equal((await scanWorkspace(options)).graph.workspace.projects[0].id,"inside");
  await symlink(resolve(root,"inside"),resolve(root,"redirected"),"junction");
  await assert.rejects(scanWorkspace({...options,projects:[{...projects[0],path:"redirected"}]}),/became a symlink/);
});

test("default CLI scans only update .atlas without leaving files in home, temp or source directories",async()=>{
  const base=testDirectory("atlas-isolated-");
  const home=resolve(base,"home");
  const tmp=resolve(base,"temp");
  const cwd=resolve(base,"project");
  await mkdir(home);
  await mkdir(tmp);
  await writeSources(cwd,{"src/main.ts":"export const answer = 1;"});
  const env={...process.env,HOME:home,USERPROFILE:home,XDG_CACHE_HOME:home,TMPDIR:tmp,TEMP:tmp,TMP:tmp};
  const contents=async ()=>(await readdir(base,{recursive:true})).map(f=>f.replaceAll("\\","/")).sort();
  const before=await contents();
  let files;
  for (const flags of [[],[],["--no-cache"]]) {
    const result=spawnSync(process.execPath,[resolve("dist/cli/index.js"),"scan",...flags],{cwd,env,encoding:"utf8",timeout:30000});
    assert.equal(result.status,0,result.stderr);
    const names=await contents();
    assert.deepEqual(names.filter(name=>!/^project\/\.atlas(?:\/|$)/.test(name)),before);
    assert.ok(names.includes("project/.atlas/viewer/index.html"));
    assert.ok(!names.some(name=>name.includes(".atlas-stage-") || name.endsWith(".atlas-write.lock")));
    if(files)assert.deepEqual(names,files);
    files=names;
  }
});

test("workspace rescans reuse compact member data and write only one report and viewer", async () => {
  const root = testDirectory("atlas-storage-");
  for (const folder of ["api", "worker"]) {
    await writeSources(resolve(root, folder), { "src/main.ts": "export const sample = 1;" });
  }
  const projects = await discoverProjects(root);
  const scan = () => scanWorkspace({directory: root, projects, discovered: projects.length});
  const {outputPath, graph} = await scan();
  const members = resolve(outputPath, "members");
  const folders = await readdir(members);
  assert.equal(folders.length, 2);
  const manifest = async () => (await readdir(outputPath, { recursive: true })).sort();
  const first = await manifest();
  for (const name of folders) {
    const member = resolve(members, name);
    assert.deepEqual((await readdir(member)).sort(), ["cache", "graph.json", "metadata.json", "risks.json"]);
    const data = JSON.parse(await readFile(resolve(member, "graph.json"), "utf8"));
    assert.ok(data.nodes.some(n => n.file === "src/main.ts"));
  }
  const warm = await scan();
  assert.equal(warm.metadata.cacheHit, true);
  assert.equal(warm.graph.workspace.revision, graph.workspace.revision);
  assert.deepEqual(await manifest(), first);
  const viewer = resolve(outputPath, "viewer");
  await writeFile(resolve(viewer, "theme.local.css"), "custom");
  await writeFile(resolve(root, "worker/src/new.ts"), "export const added = 1;");
  const next = await scan();
  assert.ok(next.graph.nodes.some(n => n.file === "worker/src/new.ts"));
  assert.equal(await readFile(resolve(viewer, "theme.local.css"), "utf8"), "custom");
  assert.deepEqual(await manifest(), first);
  assert.equal(JSON.parse(await readFile(resolve(viewer,"graph.json"),"utf8")).workspace.revision, next.graph.workspace.revision);
  assert.ok((await readFile(resolve(outputPath,"report.md"), "utf8")).includes(next.graph.workspace.revision));
});
