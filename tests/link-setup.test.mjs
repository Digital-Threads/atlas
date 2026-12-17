import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import {appendFile,readFile,writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import test from "node:test";
import {linkSetup} from "./fixtures/link-setup.mjs";
import {combined} from "./fixtures/combined.mjs";

const invoke=(cwd,...args)=>execFileSync(process.execPath,[resolve("dist/cli/index.js"),...args],
  {cwd,encoding:"utf8",stdio:"pipe",env:{...process.env,LC_ALL:"en_US.UTF-8"}});

test("Discovery groups domains, compares only known workflow paths and persists only reviewed rules",async()=>{
  const {root,members,run}=await linkSetup();
  const {graph,outputPath}=await run();
  const first=graph.workspace;
  const rules=resolve(root,".atlas/links.json");
  assert.deepEqual(first.proposals.map(p=>[p.kind,p.calls.length]),[["route",2],["domain",2]]);
  assert.equal(first.proposals[0].target,"orders/main");
  assert.equal(first.proposals[0].basePath,"/hooks/ready");
  assert.ok(first.links.every(l=>!l.handler));
  for(const file of ["graph.json","viewer/flow-data.js","viewer/catalog-data.js","report.md"])
    assert.doesNotMatch(await readFile(resolve(outputPath,file),"utf8"),/SHOULD_STAY_PRIVATE|hidden.host.local/);
  const setup=(...options)=>invoke(root,"workspace","setup",...options);
  assert.match(setup(),/orders\/main/);
  assert.throws(()=>setup("--accept","42"));
  await assert.rejects(readFile(rules),{code:"ENOENT"});
  setup("--accept","1");
  const next=(await run()).graph.workspace;
  assert.equal(next.links.filter(l=>l.status==="linked").length,1);
  assert.equal(next.links.filter(l=>l.status==="incompatible").length,1);
  assert.equal(next.proposals.length,1);
  assert.equal(next.proposals[0].kind,"domain");
  const before=await readFile(rules,"utf8");
  const edited=JSON.parse(before);
  edited.projects.find(p=>p.id==="orders").path="different/orders";
  await writeFile(rules,JSON.stringify(edited));
  assert.throws(()=>setup("--accept","1"),/Saved project directories changed/);
  await writeFile(rules,before);
  setup("--accept","1");
  const result=await run();
  const ws=result.graph.workspace;
  assert.equal(ws.links.filter(l=>l.status==="external").length,2);
  assert.equal(ws.proposals,undefined);
  assert.equal(ws.links.find(l=>l.client==="orders.internal").status,"unresolved");
  assert.equal(ws.localRules.bindings,2);
  assert.equal((await run()).metadata.cacheHit,true);
  const subset=(await run(members.filter(p=>p.id!=="orders"))).graph.workspace;
  assert.equal(subset.localRules.skipped,1);
  assert.equal(subset.localRules.ignored[0].reason,"unselected");
  assert.equal(subset.localRules.ignored[0].kind,"bindings");
  assert.ok(!subset.links.some(l=>l.handler));
  assert.equal((await run()).graph.workspace.revision,ws.revision);
  const saved=JSON.parse(await readFile(rules,"utf8"));
  saved.projects.find(p=>p.id==="orders").path="../elsewhere";
  await writeFile(rules,JSON.stringify(saved));
  assert.ok(!(await run()).graph.workspace.links.some(l=>l.handler));
});

test("A deployment path conflict, ignored workflow or ambiguous receiver suppresses the proposal",async()=>{
  const {root,run}=await linkSetup();
  const file=resolve(root,"sender/.github/workflows/release.yml");
  const yaml=await readFile(file,"utf8");
  const check=async opts=>assert.ok(!(await run(undefined,opts)).graph.workspace.proposals.some(p=>p.kind==="route"));
  await check({ignore:[".github/"]});
  await appendFile(file,"          ORDER_URL=https://private.example.org/another/path\n");
  await check();
  await writeFile(file,yaml.replace("/hooks/ready","/hooks/ready?token=private"));
  await check();
  await writeFile(file,yaml);
  const source=resolve(root,"orders/src/main.ts");
  await writeFile(source,(await readFile(source,"utf8")).replace("done(){}",'done(){} @Post("ready") other(){}'));
  await check();
});

test("Explicit import only reuses rules for matching discovered roots and never overwrites a previous choice silently",async()=>{
  const {dir,workspace}=await combined();
  const other=await combined();
  const setup=file=>invoke(dir,"workspace","setup","--from",file);
  assert.throws(()=>setup(other.workspace));
  setup(workspace);
  assert.throws(()=>setup(workspace));
  const scan=invoke(dir,"scan","--all");
  assert.match(scan,/links.json/);
  const report=JSON.parse(await readFile(resolve(dir,".atlas/graph.json"),"utf8"));
  assert.ok(report.workspace.links.some(l=>l.protocol==="grpc" && l.status==="linked"));
  assert.equal(report.workspace.localRules.bindings,3);
});
