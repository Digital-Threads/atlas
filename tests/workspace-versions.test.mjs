import assert from "node:assert/strict";
import {readFile,writeFile,rename,symlink} from "node:fs/promises";
import {resolve} from "node:path";
import test from "node:test";
import {scanWorkspace,requestFlow,buildRequestIndex} from "../dist/index.js";
import {combined} from "./fixtures/combined.mjs";
import {versions} from "./fixtures/versions.mjs";

test("R30 · the installed RPC survives checkout changes without silently assuming compatibility",async()=>{
  const {workspace,pkg,checkout,schema,release}=await versions();
  const run=async()=>{
    const {graph,outputPath}=await scanWorkspace({workspace});
    const link=graph.workspace.links.find(l=>l.protocol==="grpc");
    const calls=graph.edges.filter(e=>e.type==="calls"&&e.from===link.caller&&e.metadata?.workspaceLink);
    assert.equal(calls.length,link.status==="linked"?1:0);
    const flow=requestFlow(buildRequestIndex(graph),"gateway::route:GET:/pages");
    assert.equal(flow.steps.at(-1).remote.operation,link.operation);
    return {link,revision:graph.workspace.revision,report:await readFile(resolve(outputPath,"report.md"),"utf8")};
  };
  const first=await run();
  assert.equal(first.link.status,"linked");
  assert.equal(first.link.contract.comparison,"identical");
  assert.equal(first.link.contract.client.file,"gateway/node_modules/catalog-proto/catalog.proto");
  assert.equal(first.link.contract.client.version,"1.0.0");
  assert.equal(first.link.contract.version,"2.0.0");
  assert.ok(first.report.includes("identical"));
  await release(checkout,"2.0.0",schema.replace("string title","int64 title"));
  const changed=await run();
  assert.equal(changed.link.reason,"schema_changed");
  assert.equal(changed.link.handler,undefined);
  await release(checkout,"2.0.0",schema.replace("List(","Other("));
  const removed=await run();
  assert.equal(removed.link.reason,"missing_contract");
  assert.equal(removed.link.contract.client.startLine,3);
  assert.equal(removed.link.operation,"shop.v1.Catalog.List");
  assert.equal(removed.link.handler,undefined);
  await release(checkout,"1.0.0",schema);
  const restored=await run();
  assert.equal(restored.link.status,"linked");
  await release(pkg,"1.0.0",schema.replace("List(","Missing("));
  const stale=await run();
  assert.notEqual(stale.revision,restored.revision);
  assert.equal(stale.link.reason,"missing_client_operation");
  await release(pkg,"3.0.0",schema);
  assert.equal((await run()).link.reason,"installed_conflict");
  await rename(pkg,pkg+"-real");
  await symlink(pkg+"-real",pkg,"dir");
  assert.ok(!(await run()).link.contract.client);
  await writeFile(resolve(checkout,"package.json"),JSON.stringify({name:"catalog-proto",version:"2.0.0"}));
  const unknown=await run();
  assert.equal(unknown.link.status,"unresolved");
  assert.equal(unknown.link.reason,"version_mismatch");
});

test("MS04 · receiver dependency drift is different from an unknown version", async()=>{
  const {dir,workspace}=await combined();
  const file=resolve(dir,"catalog/package.json");
  const pkg=JSON.parse(await readFile(file,"utf8"));
  for(const [spec,expected] of [["2.0.0","version_mismatch"],["^1.0.0","unknown_version"],["1.0.0",undefined]]) {
    await writeFile(file,JSON.stringify({...pkg,dependencies:{...pkg.dependencies,"catalog-proto":spec}}));
    const {graph}=await scanWorkspace({workspace});
    const link=graph.workspace.links.find(l=>l.protocol==="grpc");
    assert.equal(link.reason,expected);
    assert.equal(link.status,expected?"unresolved":"linked");
    assert.equal(Boolean(link.handler),!expected);
  }
});
