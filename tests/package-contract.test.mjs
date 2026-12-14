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
