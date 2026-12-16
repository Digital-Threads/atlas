import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { readFile, readdir, rename, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { querySearch, requestFlow, scanWorkspace } from "../dist/index.js";
import { addServiceLoad, largeWorkspace } from "./fixtures/large-workspace.mjs";
import { readCatalog, readFlow, readMethods, readProjectMethods } from "./fixtures/offline.mjs";

const full=process.env.ATLAS_LARGE_WORKSPACE==="full";
const large=full || process.env.ATLAS_LARGE_WORKSPACE==="1";
const text=file=>readFile(file,"utf8");
const json=async file=>JSON.parse(await text(file));
const route="gateway::route:GET:/pages";

async function verify(output) {
  const file=name=>resolve(output,name);
  const graph=await json(file("graph.json"));
  const {revision}=graph.workspace;
  const catalog=await readCatalog(output);
  const flow=await readFlow(output);
  assert.equal(catalog.revision,revision);
  assert.equal(flow.snapshot,revision);
  assert.deepEqual(flow.workspace,graph.workspace);
  assert.equal((await readMethods(output)).revision,revision);
  assert.equal((await json(file("metadata.json"))).inputFingerprint,revision);
  assert.equal(await text(file("viewer/graph.json")),await text(file("graph.json")));
  assert.ok((await text(file("report.md"))).includes(revision));
  assert.equal(querySearch(graph,"SnapshotService").revision,revision);
  const rpc=requestFlow(flow,route).steps.at(-1);
  assert.equal(rpc.target,"catalog::method:PageController.list");
  assert.equal(rpc.remote.server.startLine,6);
  const ids=new Set();
  for(const [project,name] of Object.entries(catalog.previewFiles)){
    const data=await readProjectMethods(output,name);
    assert.equal(data.revision,revision);
    assert.equal(data.project,project);
    for(const id of Object.keys(data.previews)){
      assert.ok(id.startsWith(project+"::"));
      assert.ok(!ids.has(id) && !flow.methods[id]);
      ids.add(id);
    }
    if(project!=="contract")assert.ok(data.previews[project+"::method:SnapshotService.inspect0"].includes("source-"+project));
  }
  for(const n of graph.nodes)if(n.type==="method" && typeof n.metadata?.sourcePreview==="string"){
    assert.ok(ids.has(n.id)||flow.methods[n.id]);
  }
  return {catalog,flow,revision};
}

async function published(output) {
  const hash=createHash("sha256");
  for(const file of ["graph.json","report.md","risks.json","metadata.json",
    ...(await readdir(resolve(output,"viewer"))).sort().map(f=>"viewer/"+f)]){
    hash.update(file).update(await readFile(resolve(output,file)));
  }
  return hash.digest("hex");
}

test("R37 · revisions, per-service previews, member removal and interrupted updates stay consistent",async()=>{
  const {dir,manifest,workspace,services}=await largeWorkspace(large?500:2);
  if(full) await addServiceLoad(dir,services);
  const output=resolve(dir,".atlas/workspaces/shop");
  const viewer=name=>resolve(output,"viewer",name);
  const path=name=>resolve(dir,name);
  const git=(...args)=>execFileSync("git",["-c","commit.gpgsign=false","-c","core.hooksPath=disabled",
    "-c","user.name=Atlas fixture","-c","user.email=fixture@example.invalid",...args],{cwd:path("archive"),encoding:"utf8"}).trim();
  git("init","-q");
  git("add","--",".");
  git("commit","-qm","Start");
  const all=manifest.projects.map(p=>p.id);
  let previous;
  const run=async (label,expected,extra={})=>{
    const parsed=[];
    const start=performance.now();
    const {metadata,graph}=await scanWorkspace({workspace,...extra,onProgress:({stage,message})=>{
      if(stage==="build_graph")parsed.push(message.split("]")[0].slice(1));
    }});
    const ms=Math.round(performance.now()-start);
    assert.deepEqual(parsed,expected,label);
    const result=await verify(output);
    assert.equal(result.revision,graph.workspace.revision);
    if(large)console.log(JSON.stringify({label,ms,parsed,reused:metadata.reusedLinks,total:graph.workspace.links.length,
      nodes:graph.nodes.length,edges:graph.edges.length}));
    if(previous)assert.equal(result.revision===previous,["warm","repair","rebuild"].includes(label),label);
    previous=result.revision;
    return {...result,graph,metadata};
  };
  const initial=await run("cold",all);
  if(full)assert.ok(initial.graph.nodes.length>=40000 && initial.graph.edges.length>=100000);
  const {previewFiles}=initial.catalog;
  const archive=state=>state.graph.workspace.projects.find(p=>p.id==="archive");
  assert.equal(archive(initial).commit,git("rev-parse","HEAD"));
  assert.ok((await run("warm",[])).metadata.cacheHit);
  await unlink(viewer(previewFiles.archive));
  await writeFile(viewer(previewFiles.events),await text(viewer(previewFiles.gateway)));
  assert.ok((await run("repair",[])).metadata.cacheHit);
  const notes=viewer("method-data."+"0".repeat(32)+".js");
  await writeFile(notes,"my file");
  const service=path("cms/src/main.ts");
  await writeFile(service,(await text(service)).replace("return [];","return [42];"));
  const edited=await run("service",["cms"]);
  assert.ok(edited.flow.methods["cms::method:PageController.content"].code.includes("[42]"));
  assert.ok(edited.metadata.reusedLinks>0 && edited.metadata.reusedLinks<3);
  const schema=path("contract/catalog.proto");
  await writeFile(schema,(await text(schema)).replace("title = 1","caption = 1"));
  const schemaEdit=await run("contract",["contract"]);
  assert.ok(schemaEdit.catalog.nodes.some(n=>n.type==="rpc_field"&&n.label.includes("caption")));
  assert.ok(!schemaEdit.catalog.nodes.some(n=>n.type==="rpc_field"&&n.label.includes("title")));
  manifest.bindings.find(b=>b.client==="cms.invalid").target="archive/main";
  await writeFile(workspace,JSON.stringify(manifest));
  const rebound=await run("binding",[]);
  assert.ok(rebound.graph.workspace.links.some(l=>l.source==="gateway"&&l.destination==="archive"));
  const local=path("archive/src/main.ts");
  const before=await stat(local);
  await writeFile(local,(await text(local)).replace("archived","reviewed"));
  await utimes(local,before.atime,before.mtime);
  const dirty=await run("working-tree",["archive"]);
  assert.equal(archive(dirty).commit,archive(initial).commit);
  assert.notEqual(archive(dirty).revision,archive(initial).revision);
  // Size and mtime intentionally match the index. Force Git to read the
  // edited content even when its stat cache cannot distinguish the two.
  git("add","--renormalize","--","src/main.ts");
  git("commit","-qm","Change only Git identity of the already scanned source");
  const committed=await run("commit",[]);
  assert.notEqual(archive(committed).commit,archive(dirty).commit);
  assert.equal(archive(committed).revision,archive(dirty).revision);
  manifest.projects=manifest.projects.filter(p=>p.id!=="archive");
  manifest.bindings=manifest.bindings.filter(b=>b.client!=="cms.invalid");
  await writeFile(workspace,JSON.stringify(manifest));
  const removed=await run("remove",[]);
  assert.ok(!removed.graph.workspace.links.some(l=>l.destination==="archive"));
  assert.ok(!removed.catalog.nodes.some(n=>n.project==="archive"));
  assert.ok(!removed.catalog.previewFiles.archive);
  await assert.rejects(stat(viewer(previewFiles.archive)),{code:"ENOENT"});
  assert.equal(await text(notes),"my file");
  const intact=await published(output);
  let interrupted=false;
  await assert.rejects(scanWorkspace({workspace,onProgress:({stage,message})=>{
    if(!interrupted && stage==="scan_files" && message.startsWith("[events]")){
      interrupted=true;
      writeFileSync(service,"export const replaced = true;");
    }
  }}),/Workspace changed during the scan \(cms\)/);
  assert.ok(interrupted);
  assert.equal(await published(output),intact);
  await rename(path("events"),path("unavailable"));
  await assert.rejects(scanWorkspace({workspace}),/required-missing/);
  assert.equal(await published(output),intact);
  await verify(output);
  await rename(path("unavailable"),path("events"));
  const recovery=await run("recover",["cms"]);
  const rebuilt=await run("rebuild",all.filter(p=>p!=="archive"),{incremental:false});
  assert.deepEqual(recovery.flow,rebuilt.flow);
  assert.deepEqual(recovery.catalog,rebuilt.catalog);
});
