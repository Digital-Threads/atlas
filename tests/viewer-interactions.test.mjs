// Exercise the exact data consumed by the shipped UI. Browser interaction,
// sizing, search and navigation are covered by tests/catalog-browser.mjs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { scanProject, indexCatalog, requestFlow, fileContext, indexDatabase, getImpact,
  indexInfrastructure, qualityFindings } from "../dist/index.js";
import { readCatalog, readFlow, readMethods } from "./fixtures/offline.mjs";

const root=await mkdtemp(resolve(tmpdir(),"atlas-interactions-"));
await cp("tests/fixtures/nest-app",root,{recursive:true,filter:p=>!p.endsWith(".atlas")});
const {graph,outputPath,risks}=await scanProject({projectPath:root});
const folder=resolve(outputPath,"viewer");
const read=name=>readFile(resolve(folder,name),"utf8");
const [raw,flow,methods]=await Promise.all([readCatalog(outputPath),readFlow(outputPath),readMethods(outputPath)]);
const catalog=indexCatalog(raw);

test("all entry points load only compiled local assets with no script evaluation",async()=>{
  const files=await readdir(folder);
  for(const entry of ["index.html","system.html","flow.html"]) {
    const html=await read(entry);
    assert.match(html,/script-src 'self';/);
    assert.doesNotMatch(html,/unsafe-eval|text\/x-dc|on(click|load|error)=/i);
    const scripts=[...html.matchAll(/<script[^>]*src="([^"]+)"[^>]*><\/script>/g)].map(m=>m[1]);
    assert.deepEqual(scripts,["./flow-data.js","./flow.js"]);
    for(const file of scripts) assert.ok(files.includes(file.slice(2)));
  }
  assert.equal(await read("index.html"),await read("system.html"));
  assert.doesNotMatch(await read("flow.js"),/\beval\(|new Function\(/);
  for(const file of ["atlas-data.js","support.js","react.production.min.js","react-dom.production.min.js"]) {
    assert.ok(!files.includes(file));
  }
});

test("the three projections agree on revision and preserve the typed graph",()=>{
  assert.equal(flow.snapshot,catalog.revision);
  assert.equal(methods.revision,catalog.revision);
  assert.deepEqual(raw.nodes.map(n=>[n.id,n.type]),graph.nodes.map(n=>[n.id,n.type]));
  const endpoints=e=>[e.id,e.from,e.to,e.type];
  assert.deepEqual(raw.edges.map(endpoints),graph.edges.map(endpoints));
  assert.ok(!JSON.stringify(raw).includes("sourcePreview"));
  assert.ok(!JSON.stringify(raw).includes(root));
  assert.equal(qualityFindings(catalog).length,risks.length);
});

test("an HTTP selection links to the correct implementation, call site, table and consumers",()=>{
  const id="route:POST:/api/users";
  const {steps}=requestFlow(flow,id);
  assert.equal(steps[1].target,"method:UsersController.create");
  assert.equal(steps.at(-1).target,"table:User");
  assert.ok(!steps.some(s=>s.target==="table:Post"));
  const proof=steps.at(-1).evidence[0];
  const line=proof.lines[0]-catalog.nodes.get(proof.owner).line;
  assert.match(methods.previews[proof.owner].split("\n")[line],/user\.create/);
  assert.ok(getImpact(catalog,"table:User").paths.some(p=>p.source.id===id && p.kind==="write"));
  assert.ok(fileContext(catalog,catalog.nodes.get("file:src/users.service.ts")).processes.some(n=>n.id===id));
});

test("modules, ports, asynchronous work, linked tables and delivery stay navigable",()=>{
  const outgoing=(id,type)=>catalog.outgoing.get(id)?.filter(e=>e.type===type) ?? [];
  assert.ok(outgoing("module:AppModule","imports").length);
  assert.ok(outgoing("module:AppModule","provides").length);
  assert.ok(outgoing("adapter:CreateUserAdapter","implements").some(e=>e.to==="port:CreateUserPort"));
  assert.ok(outgoing("method:OrderPublisher.publishOrder","publishes_to").some(e=>e.to==="message_topic:orders.created"));
  assert.ok(outgoing("message_topic:orders.created","delivers_to").length);
  assert.equal(indexDatabase(catalog).size,12);
  assert.equal(outgoing("table:profiles","references").filter(e=>e.to==="table:users").length,2);
  const ops=indexInfrastructure(catalog);
  for (const type of ["workflow","deployment","scheduled_job","container"]) assert.ok(ops.items.some(n=>n.type===type),type);
});

test("older viewer gives actionable CLI feedback and a warm scan refreshes it without replacing user files",async()=>{
  const dir=await mkdtemp(resolve(tmpdir(),"atlas-upgrade-"));
  await scanProject({projectPath:dir});
  const viewer=resolve(dir,".atlas/viewer");
  const html=resolve(viewer,"index.html");
  await writeFile(html,'<script type="text/x-dc"></script>');
  await writeFile(resolve(viewer,"theme.local.css"),"/* local overrides */");
  await writeFile(resolve(viewer,"notes.txt"),"keep");
  const metadata=resolve(dir,".atlas/metadata.json");
  const before=JSON.parse(await readFile(metadata,"utf8"));
  await writeFile(metadata,JSON.stringify({...before,viewerFingerprint:"old"}));
  for(const command of ["serve","open"]) {
    const result=spawnSync(process.execPath,["dist/cli/index.js",command,"--path",dir],{encoding:"utf8",timeout:5000});
    assert.notEqual(result.status,0);
    assert.match(result.stderr,/atlas scan/);
  }
  const refreshed=await scanProject({projectPath:dir});
  assert.equal(refreshed.metadata.cacheHit,true);
  assert.match(await readFile(html,"utf8"),/data-view="system"/);
  assert.equal(await readFile(resolve(viewer,"theme.local.css"),"utf8"),"/* local overrides */");
  assert.equal(await readFile(resolve(viewer,"notes.txt"),"utf8"),"keep");
});
