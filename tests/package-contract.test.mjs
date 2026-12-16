import {scanSource} from "./fixtures/scan-source.mjs";
import assert from "node:assert/strict";
import { cp, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { scanWorkspace, buildRequestIndex, requestFlow } from "../dist/index.js";
import { contracts } from "./fixtures/contracts.mjs";

test("a declared package, lock and contract must agree before ts-rest can supply an HTTP address",async()=>{
  const { workspace, version, declare, install, dir, manifest } = await contracts();
  const run = async () => {
    const {graph} = await scanWorkspace({workspace});
    const index = buildRequestIndex(graph);
    assert.equal(index.routes.length,1);
    const route = index.routes[0];
    const pkg = graph.workspace.packages[0];
    assert.equal(pkg.candidates,1);
    assert.equal(route.handlers.length,1);
    assert.ok(graph.edges.every(e=>graph.nodes.some(n=>n.id===e.from) && graph.nodes.some(n=>n.id===e.to)));
    if (pkg.status !== "match") {
      assert.equal(graph.stats.byNodeType.route ?? 0,0);
      assert.ok(route.addressUnknown);
      assert.equal(pkg.resolved,0);
      assert.ok(!route.label.includes("/pages"));
    } else {
      assert.equal(route.label,"GET /public/pages");
      assert.equal(pkg.resolved,1);
      assert.equal(route.contractSource.file,"contract/src/domain.ts");
      assert.ok(graph.edges.some(e=>e.from===route.id && e.to==="contract::file:src/domain.ts"));
      assert.equal(requestFlow(index,route.id).steps[1].target,"backend::method:PageController.list");
    }
    return {route,pkg};
  };
  const wrong = await run();
  assert.equal(wrong.pkg.status,"mismatch");
  assert.equal(wrong.route.contractCandidate.label,"GET /public/pages");
  await version("1.0.0");
  assert.equal((await run()).pkg.status,"match");
  await declare("^1.0.0");
  assert.equal((await run()).pkg.status,"unknown");
  await install("1.0.0");
  assert.equal((await run()).pkg.status,"match");
  await declare("1.1.0");
  assert.equal((await run()).pkg.status,"conflict");
  await declare("1.0.0");
  await cp(resolve(dir,"contract"),resolve(dir,"other"),{recursive:true});
  manifest.projects.push({id:"other",path:"other"});
  await writeFile(workspace,JSON.stringify(manifest));
  const duplicate = await run();
  assert.equal(duplicate.pkg.status,"unknown");
  assert.equal(duplicate.route.contractCandidate,undefined);
});

test("R30 · an installed ts-rest source retains its original address when a checkout removes the operation", async()=>{
  const {workspace,version,install,dir}=await contracts();
  const location=resolve(dir,"backend/node_modules/@demo/client");
  await version("1.0.0");
  await install("1.0.0");
  await cp(resolve(dir,"contract"),location,{recursive:true});
  await version("2.0.0");
  await writeFile(resolve(dir,"contract/src/domain.ts"),"export const pagesContract={renamed:{method:'GET',path:'/latest'}};");
  const scan=async()=>{
    const {graph}=await scanWorkspace({workspace});
    const index=buildRequestIndex(graph);
    return {route:index.routes[0],pkg:graph.workspace.packages[0],revision:graph.workspace.revision};
  };
  const first=await scan();
  assert.equal(first.route.label,"GET /public/pages");
  assert.equal(first.route.contractSource.file,"backend/node_modules/@demo/client/src/domain.ts");
  assert.equal(first.pkg.packageVersion,"1.0.0");
  assert.equal(first.pkg.version,"2.0.0");
  await writeFile(resolve(location,"src/domain.ts"),"export const pagesContract={list:{method:'GET',path:'/stable'}};");
  const second=await scan();
  assert.equal(second.route.label,"GET /public/stable");
  assert.notEqual(first.revision,second.revision);
  await writeFile(resolve(location,"package.json"),JSON.stringify({name:"@demo/client",version:"0.9.0",main:"./src/index.ts"}));
  const conflict=await scan();
  assert.equal(conflict.pkg.status,"conflict");
  assert.ok(conflict.route.addressUnknown);
});

test("Bun root resolutions distinguish an outdated npm checkout from conflicting active locks",async()=>{
  const {workspace,version,dir}=await contracts();
  await version("1.0.0");
  const root=resolve(dir,"backend");
  await writeFile(resolve(root,"bun.lock"),'{"lockfileVersion":1,"workspaces":{"":{"dependencies":{"@demo/client":"1.0.0"}}},"packages":{"@demo/client":["@demo/client@1.0.0","private-registry-info",{}],},}');
  const npm=declared=>writeFile(resolve(root,"package-lock.json"),JSON.stringify({packages:{
    "":{dependencies:{"@demo/client":declared}},"node_modules/@demo/client":{version:"0.9.0"}
  }}));
  const scan=async(ignore=[])=>{
    const {graph}=await scanWorkspace({workspace,ignore});
    assert.ok(!JSON.stringify(graph).includes("private-registry-info"));
    return graph.workspace.packages[0];
  };
  const first=await scan();
  assert.equal(first.lockfile,"bun.lock");
  assert.equal(first.resolved,1);
  await npm("0.9.0");
  assert.equal((await scan()).status,"conflict");
  await cp(resolve(dir,"contract"),resolve(root,"node_modules/@demo/client"),{recursive:true});
  const both=await scan();
  assert.equal(both.staleNpm,"0.9.0");
  assert.equal(both.installed,"1.0.0");
  assert.equal(both.resolved,1);
  assert.equal((await scan(["bun.lock"])).status,"conflict");
  await npm("1.0.0");
  assert.equal((await scan()).status,"conflict");
});

test("a ts-rest implementation participates in the primary path, nested callbacks and unrelated handlers stay separate",async()=>{
  const {graph}=await scanSource({"src/catalog.ts":`
    import {Controller,Injectable} from "@nestjs/common";
    import {TsRestHandler,tsRestHandler as endpoint} from "@ts-rest/nest";
    const api={list:{method:"GET",path:"/books"},one:{method:"GET",path:"/book"},other:{method:"POST",path:"/book"}};
    @Injectable() class LibraryService { list(){} deferred(){} }
    @Controller() class LibraryController {
      constructor(private readonly library:LibraryService){}
      @TsRestHandler(api.list) list(){return endpoint(api.list, async()=>{
        setTimeout(()=>this.library.deferred(),100);
        return this.library.list();
      })}
      @TsRestHandler(api.one) one(){return endpoint(api.list,()=>this.library.list())}
      @TsRestHandler(api.other) other(){const endpoint=mock;return endpoint(api.other,()=>this.library.list())}
    }`});
  const index=buildRequestIndex(graph);
  const find=label=>requestFlow(index,index.routes.find(r=>r.label===label).id);
  const list=find("GET /books");
  assert.deepEqual(list.steps.map(s=>s.label),["GET /books","LibraryController.list","LibraryService.list"]);
  assert.ok(list.warnings.includes("separate_branch"));
  for(const label of ["GET /book","POST /book"])assert.equal(find(label).steps.length,2);
});
