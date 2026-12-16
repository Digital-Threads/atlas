// Caller supplies an already filtered, isolated project and an optional local
// dependency tree. Never install dependencies, execute project code or print paths.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { scanProject, buildRequestIndex, requestFlow } from "../dist/index.js";
import { scaleSources } from "./fixtures/scale.mjs";
import { writeSources } from "./fixtures/scan-source.mjs";

process.umask(0o077);
const [, , mode, input, dependencies] = process.argv;
const ms = start=>Math.round(performance.now()-start);
const digest = items=>createHash("sha256").update(JSON.stringify(items)).digest("hex");
if (mode === "worker") {
  const start = performance.now();
  let write;
  const {graph,metadata} = await scanProject({projectPath:input, incremental:dependencies!=="cold",
    onProgress: p=>{ if(p.stage==="write_outputs") write=performance.now(); }});
  const scan = ms(start);
  const indexing = performance.now(), index = buildRequestIndex(graph);
  const indexMs = ms(indexing);
  const path = performance.now();
  for (const route of index.routes) requestFlow(index,route.id);
  console.log(JSON.stringify({scan,write:write?ms(write)-ms(indexing):0,indexMs,pathsMs:ms(path),
    peakMiB:Math.round(process.resourceUsage().maxRSS/1024),hash:metadata.inputFingerprint,hit:metadata.cacheHit,
    files:metadata.filesScanned,nodes:graph.nodes.length,edges:graph.edges.length,issues:graph.unresolvedEdges?.length??0,
    ids:digest(graph.nodes.map(n=>n.id)),edgesHash:digest(graph.edges.map(e=>[e.id,e.from,e.to,e.type])),routes:index.routes.length,
    evidence:digest([index.routes,index.methods]),original:index.routes.some(r=>r.label==="GET /c99/r9"),
    edited:index.routes.some(r=>r.label==="GET /c99/revised")}));
} else {
  const root=await mkdtemp(resolve(tmpdir(),"atlas-measure-"));
  function run(name,project,temperature) {
    const start=performance.now();
    const result=spawnSync(process.execPath,["--max-old-space-size=6500",fileURLToPath(import.meta.url),"worker",project,temperature],{encoding:"utf8"});
    if(result.status!==0) throw new Error("Isolated measurement failed: "+(result.signal??result.status));
    const data=JSON.parse(result.stdout.trim().split("\n").at(-1));
    const publicRow=Object.fromEntries(Object.entries(data).filter(([k])=>!["hash","ids","edgesHash","evidence"].includes(k)));
    console.log(JSON.stringify({name,wall:ms(start),...publicRow}));
    return data;
  }
  if(mode==="pair") {
    assert.ok(input&&dependencies);
    const isolated=resolve(root,"isolated/app"), installed=resolve(root,"installed/app");
    for(const dest of [isolated,installed]) await cp(input,dest,{recursive:true,
      filter:p=>!/(?:^|[/\\])(?:node_modules|\.atlas|\.git|\.env[^/\\]*)$/.test(p)});
    await symlink(resolve(dependencies),resolve(installed,"node_modules"),"junction");
    const a=run("isolated",isolated,"cold"), b=run("installed",installed,"cold");
    assert.equal(a.hash,b.hash);
    const getEdges=async dir=>new Set(JSON.parse(await readFile(resolve(dir,".atlas/graph.json"),"utf8")).edges.map(e=>e.id));
    const left=await getEdges(isolated),right=await getEdges(installed);
    console.log({sameInput:true,sameNodeIds:a.ids===b.ids,sameEdgeIds:a.edgesHash===b.edgesHash,
      onlyIsolated:[...left].filter(id=>!right.has(id)).length,onlyInstalled:[...right].filter(id=>!left.has(id)).length});
  } else {
    const files=scaleSources();
    await writeSources(root,files);
    const cold=Array.from({length:5},()=>run("cold",root,"cold"));
    const warm=Array.from({length:5},()=>run("warm",root,"warm"));
    for(const row of [...cold,...warm]) {
      assert.equal(row.hash,cold[0].hash);
      assert.equal(row.ids,cold[0].ids);
      assert.equal(row.edgesHash,cold[0].edgesHash);
      assert.equal(row.evidence,cold[0].evidence);
      assert.equal(row.routes,1000);
      assert.ok(row.original&&!row.edited);
    }
    assert.ok(warm.every(r=>r.hit));
    const file="src/controller-99.ts";
    await writeFile(resolve(root,file),files[file].replace('"r9"','"revised"'));
    const edited=run("edited",root,"warm");
    assert.ok(!edited.hit&&!edited.original&&edited.edited&&edited.hash!==cold[0].hash);
    const rebuilt=run("rebuild",root,"cold");
    for(const key of ["hash","ids","edgesHash","routes","evidence"])assert.equal(edited[key],rebuilt[key]);
    assert.ok(!rebuilt.original && rebuilt.edited);
  }
}
