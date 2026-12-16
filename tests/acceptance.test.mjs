import { readCatalog } from "./fixtures/offline.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { buildRequestIndex, GraphQuery, mergeRuntimeEvidence, requestFlow, scanProject, scanWorkspace } from "../dist/index.js";
import { evidence, prohibited, foreignKeys } from "./fixtures/acceptance.mjs";
import { smallCases } from "./fixtures/analyzer-cases.mjs";
import { messaging } from "./fixtures/channels.mjs";
import { expected } from "./fixtures/workspace.mjs";
import { scanSource, writeSources } from "./fixtures/scan-source.mjs";

test("R01–R12 · audit expectations reference source files, agree with exports and reject neighbouring evidence",async()=>{
  const samples={R04:"direct",R07:"routes",R08:"apps",R12:"imports"};
  for(const [id,[file,examples]] of Object.entries(evidence)){
    const text=samples[id] ? smallCases[samples[id]][file] :
      await readFile(resolve("tests/fixtures",id==="R11"?"request-branches":"nest-app",file),"utf8");
    for(const [line,fragment] of examples) assert.ok(text.split(/\r?\n/)[line-1].includes(fragment),id+" "+file+":"+line);
  }
  const root=await mkdtemp(resolve(tmpdir(),"atlas-oracle-"));
  await cp("tests/fixtures/nest-app",root,{recursive:true,filter:p=>!p.endsWith(".atlas")});
  const {graph,risks,outputPath}=await scanProject({projectPath:root});
  const data=await readCatalog(outputPath);
  const index=buildRequestIndex(graph);
  const post=requestFlow(index,"route:POST:/api/users");
  const del=requestFlow(index,prohibited.R09);
  assert.deepEqual(post.steps.slice(-3).map(s=>s.evidence[0].lines[0]),evidence.R01[1].map(p=>p[0]));
  assert.ok(!post.steps.some(s=>[prohibited.R01,prohibited.R09].includes(s.target)));
  assert.ok(!del.steps.some(s=>s.kind===prohibited.R02));
  assert.ok(!risks.some(r=>r.type===prohibited.R03 && r.nodeId==="service:CheckoutService"));
  assert.ok(!(await scanSource(smallCases.direct)).risks.some(r=>r.type==="controller-database-access" && r.nodeId.includes(prohibited.R04)));
  const merged=mergeRuntimeEvidence(graph,[{from:post.steps[0].target,type:"handles",to:post.steps[1].target}]);
  assert.deepEqual(merged.edges.filter(e=>e.from==="table:profiles" && e.type==="references")
    .flatMap(e=>e.metadata.sourceColumns).sort(),[...foreignKeys].sort());
  const tables=new GraphQuery(graph).findTables();
  assert.ok(!tables.some(t=>prohibited.R06.includes(t.type)));
  assert.equal(tables.length,data.nodes.filter(n=>n.type==="table").length);
  assert.deepEqual(tables.map(n=>n.id).sort(),data.nodes.filter(n=>n.type==="table").map(n=>n.id).sort());
  assert.equal(risks.length,data.nodes.filter(n=>n.type==="risk").length);
  const inputs=async files=>buildRequestIndex((await scanSource(files)).graph).routes;
  assert.ok(!(await inputs(smallCases.routes)).some(r=>r.label.includes(prohibited.R07)));
  assert.ok(!(await inputs(smallCases.apps)).some(r=>r.label.includes(prohibited.R08)));
  const event=new GraphQuery(graph).findAsyncFlow("message_topic:orders.created");
  assert.ok(event.nodes.some(n=>n.id==="method:OrderPublisher.publishOrder"));
  assert.ok(!event.nodes.some(n=>n.label.includes(prohibited.R10)));
  const types=await scanSource({"src/main.ts":await readFile("tests/fixtures/request-branches/src/main.ts","utf8")});
  const ping=types.graph.nodes.find(n=>n.id==="method:CheckService.ping");
  assert.equal(ping.metadata.returnType,"string");
  assert.notEqual(ping.metadata.returnType,prohibited.R11);
  const imports=(await scanSource(smallCases.imports)).graph.edges.filter(e=>e.type==="imports");
  assert.ok(imports.length && imports.every(e=>!e.to.includes(prohibited.R12)));
});

test("W01 · six Git roots, two apps in one member, uncommitted edit, rebinding and isolated output", async()=>{
  const {dir,workspace,manifest}=await messaging();
  const archive=resolve(dir,"archive");
  await writeSources(archive,{"apps/review/src/main.ts":'import {Controller,Get} from "@nestjs/common"; @Controller("pages") class Preview { @Get() preview(){} }'});
  const git=(cwd,...args)=>execFileSync("git",["-c","commit.gpgsign=false","-c","core.hooksPath=disabled","-c","user.name=Atlas fixture","-c","user.email=fixture@example.invalid",...args],{cwd,encoding:"utf8"});
  for(const p of manifest.projects) {
    const member=resolve(dir,p.id);
    git(member,"init","-q");
    git(member,"add","--",".");
    git(member,"commit","-qm","Initial "+p.id);
  }
  const scan=()=>scanWorkspace({workspace});
  const first=await scan();
  const projects = first.graph.workspace.projects;
  assert.equal(projects.length,expected.R38.projects);
  assert.deepEqual(projects.find(p=>p.id==="archive").applications,["main","review"]);
  const links=first.graph.workspace.links;
  const rpc=links.find(l=>l.protocol==="grpc");
  assert.deepEqual([rpc.site,rpc.contract,rpc.server].map(s=>[s.file,s.startLine]),
    expected.R32.path.map(([root,file,line])=>[root+"/"+file,line]));
  assert.deepEqual(links.filter(l=>l.protocol==="http").map(l=>[l.source,l.destination,l.operation.split(" ")[1]]).sort(),[...expected.R31.calls].sort());
  const kafka=links.filter(l=>l.protocol==="kafka");
  assert.equal(kafka.length,expected.R33.deliveries);
  assert.equal(kafka.reduce((n,l)=>n+l.channel.replicas,0),expected.R33.replicas);
  assert.deepEqual(kafka.map(l=>l.channel.group).sort(),[...expected.R36.topicConsumers].sort());
  assert.equal(rpc.contract.version,expected.R30.version);
  assert.equal(rpc.source,expected.R35.returnTo);
  const alternate=resolve(archive,"src/main.ts");
  await writeFile(alternate,(await readFile(alternate,"utf8")).replace('"Archive"','"Catalog"'));
  assert.match(git(archive,"status","--porcelain"),/ M src\/main.ts/);
  const changed=await scan();
  assert.deepEqual(changed.graph.workspace.projects.filter((p,i)=>p.revision!==projects[i].revision).map(p=>p.id),["archive"]);
  assert.equal(changed.graph.workspace.links.find(l=>l.protocol==="grpc").handler,rpc.handler);
  manifest.bindings[0].target="archive/main";
  await writeFile(workspace,JSON.stringify(manifest));
  const rebound=await scan();
  assert.notEqual(rebound.graph.workspace.revision,changed.graph.workspace.revision);
  const destination=rebound.graph.workspace.links.find(l=>l.protocol==="grpc");
  assert.equal(destination.reason,"missing_handler");
  assert.equal(destination.handler,undefined);
  const main = await readFile(alternate,"utf8");
  await writeFile(resolve(archive,"apps/review/src/main.ts"),main);
  manifest.bindings[0].target="archive/review";
  await writeFile(workspace,JSON.stringify(manifest));
  const review = (await scan()).graph.workspace.links.find(l=>l.protocol==="grpc");
  assert.equal(review.server?.file,"archive/apps/review/src/main.ts");
  assert.ok(review.handler.startsWith("archive::"));
  assert.equal(rebound.metadata.cacheHit,false);
});
