import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { buildRequestIndex, mergeRuntimeTrace, querySearch, requestFlow, scanWorkspace } from "../dist/index.js";
import { reportIds } from "./check-inventory.mjs";
import { combined } from "./fixtures/combined.mjs";
import { readCatalog, readFlow } from "./fixtures/offline.mjs";

test("A23 · exact identities and application filters precede pagination and source matching is explicit",()=>{
  const nodes=Array.from({length:121},(_,i)=>({type:"route",id:"route:"+i,label:"GET /items/"+i,
    metadata:{app:{id:i%2?"a":"b"},sourcePreview:"metadata-only"}}));
  const graph={nodes,project:{createdAt:"test"}};
  const first=querySearch(graph,"route:1");
  assert.equal(first.results[0].node.id,"route:1");
  assert.equal(querySearch(graph,"route:12").results[0].node.id,"route:12");
  const tail=querySearch(graph,"/items",{offset:100,limit:25});
  assert.equal(tail.total,121);
  assert.equal(tail.results.length,21);
  assert.equal(tail.nextOffset,null);
  assert.equal(querySearch(graph,"/items",{appId:"a",limit:1}).total,60);
  assert.equal(querySearch(graph,"metadata-only").total,0);
  assert.equal(querySearch(graph,"metadata-only",{includeMetadata:true}).total,121);
  assert.throws(()=>querySearch(graph,"items",{limit:1001}),/limit/);
  assert.throws(()=>querySearch(graph,"items",{offset:-2}),/offset/);
});

test("A23/A25 · CLI, report, offline projections and a fresh stdio MCP session agree across a runtime merge",async()=>{
  const {dir,workspace}=await combined();
  for(const name of ["archive","catalog"]){
    const folder=resolve(dir,name,"prisma");
    await mkdir(folder);
    await writeFile(resolve(folder,"schema.prisma"),"model Shared {\n id Int @id\n}\n");
  }
  const {graph,outputPath}=await scanWorkspace({workspace});
  const revision=graph.workspace.revision;
  const rpc=graph.workspace.links.find(l=>l.protocol==="grpc");
  const entry=resolve("dist/cli/index.js");
  const args=["--workspace",workspace];
  const run=(...argv)=>JSON.parse(execFileSync(process.execPath,[entry,...argv,...args],{encoding:"utf8",stdio:"pipe"}));
  const id="gateway::route:GET:/pages";
  const tables=["archive::table:Shared","catalog::table:Shared"];
  for(const count of [0,7]){
    if(count){
      await writeFile(resolve(outputPath,"runtime.jsonl"),JSON.stringify(
        {from:rpc.caller,to:rpc.handler,type:"calls",workspaceRevision:revision,count}));
      await mergeRuntimeTrace(dir,outputPath);
    }
    const md=await readFile(resolve(outputPath,"report.md"),"utf8");
    const data=JSON.parse(await readFile(resolve(outputPath,"graph.json"),"utf8"));
    const catalog=await readCatalog(outputPath);
    const flow=await readFlow(outputPath);
    assert.equal(catalog.revision,revision);
    assert.equal(flow.snapshot,revision);
    assert.ok(md.includes("Snapshot: `"+revision+"`"));
    assert.equal(md.includes("observations 7"),!!count);
    assert.deepEqual(reportIds(md,"Tables"),tables);
    assert.deepEqual(catalog.nodes.filter(n=>n.type==="table").map(n=>n.id).sort(),tables);
    assert.equal(flow.workspace.links.find(l=>l.id===rpc.id).observations??0,count);
    const client=new Client({name:"atlas-queries",version:"1"});
    await client.connect(new StdioClientTransport({command:process.execPath,args:[entry,"mcp",...args],stderr:"pipe"}));
    const call=async(name,options)=>{
      const response=await client.callTool({name,arguments:options});
      assert.ok(!response.isError,name);
      assert.equal(response.structuredContent.revision,revision);
      return response.structuredContent;
    };
    try {
      const ambiguous=await call("atlas_get_table_profile",{query:"Shared"});
      assert.equal(ambiguous.status,"ambiguous");
      assert.equal(ambiguous.table,null);
      assert.equal(ambiguous.profile.nodes.length,0);
      assert.deepEqual(ambiguous.candidates.map(c=>c.id).sort(),tables);
      assert.equal((await call("atlas_get_table_profile",{query:"table:Shared",project:"catalog"})).table.id,tables[1]);
      assert.equal((await call("atlas_get_table_profile",{query:tables[0]})).table.id,tables[0]);
      assert.equal((await call("atlas_get_table_profile",{query:"Shared",project:"gateway"})).status,"not_found");
      const options={query:"GET /pages",type:"route",limit:2,offset:2};
      const cli=run("search",options.query,"--type","route","--limit","2","--offset","2");
      assert.deepEqual(await call("atlas_search",options),cli);
      assert.deepEqual((await call("atlas_find_node",options)).results,cli.results.map(r=>r.node));
      assert.equal(cli.nextOffset,4);
      const addresses=catalog.nodes.filter(n=>n.type==="route" && n.label===options.query);
      assert.deepEqual(cli.results.map(r=>r.node.id),addresses.slice(2,4).map(n=>n.id));
      const inventory=run("report","--json","--type","table");
      assert.deepEqual((await call("atlas_project_summary",{type:"table"})).inventory,inventory);
      assert.deepEqual(inventory.ids.sort(),tables);
      const routes=await call("atlas_find_flow",{query:options.query});
      assert.deepEqual(routes.candidates.map(r=>r.id),addresses.map(n=>n.id));
      const selected=await call("atlas_find_flow",{query:options.query,project:"gateway"});
      assert.equal(selected.route.id,id);
      assert.deepEqual(selected.request,JSON.parse(JSON.stringify(requestFlow(flow,id))));
      assert.deepEqual(selected.request,JSON.parse(JSON.stringify(requestFlow(buildRequestIndex(data),id))));
      assert.equal(selected.request.steps.at(-1).observations??0,count);
      assert.deepEqual(await call("atlas_get_impact",{id:rpc.handler}),run("impact","--id",rpc.handler));
    } finally { await client.close(); }
  }
});
