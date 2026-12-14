import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { generateReport, scanProject, scanWorkspace } from "../dist/index.js";
import { readCatalog } from "./fixtures/offline.mjs";
import { reportIds, sections } from "./check-inventory.mjs";
import { combined } from "./fixtures/combined.mjs";

const cli=resolve("dist/cli/index.js");
const run=(...args)=>execFileSync(process.execPath,[cli,"report","--json",...args],{encoding:"utf8",stdio:"pipe"});
const report=async dir=>readFile(resolve(dir,"report.md"),"utf8");
const ids=(nodes,type)=>nodes.filter(n=>n.type===type).map(n=>n.id).sort();
async function withSummary(args,check){
  const client=new Client({name:"atlas-inventory",version:"1"});
  await client.connect(new StdioClientTransport({command:process.execPath,args:[cli,"mcp",...args],stderr:"pipe"}));
  try {
    await check(async options=>{
      const reply=await client.callTool({name:"atlas_project_summary",arguments:options});
      assert.ok(!reply.isError);
      return reply.structuredContent;
    });
  } finally {await client.close();}
}

test("R06 · the report, JSON, MCP and viewer enumerate identical typed IDs before and after a rescan",async()=>{
  const root=await mkdtemp(resolve(tmpdir(),"atlas-inventory-"));
  await cp("tests/fixtures/nest-app",root,{recursive:true,filter:p=>!p.endsWith(".atlas")});
  const args=["--path",root];
  for(const extra of [0,1]){
    if(extra) await writeFile(resolve(root,"src/extra.service.ts"),"@Injectable() export class ExtraService { ping() {} }");
    const {graph,risks,outputPath}=await scanProject({projectPath:root});
    const md=await report(outputPath);
    const viewer=await readCatalog(outputPath);
    assert.ok(md.includes("Snapshot: `"+viewer.revision+"`"));
    const mismatched=generateReport(graph,[{...risks[0],id:"risk:extra"}]);
    assert.ok(mismatched.includes("Risk details unavailable"));
    assert.ok(mismatched.includes("## Additional risk records"));
    assert.ok(mismatched.includes("ID `risk:extra`"));
    assert.ok(mismatched.includes("- Risks: "+risks.length));
    assert.equal(graph.stats.byNodeType.table,12);
    assert.equal(graph.stats.byNodeType.service,7+extra);
    assert.equal(graph.stats.byNodeType.external_api,2);
    assert.equal(graph.stats.byNodeType.library,18);
    const cliSummary=JSON.parse(run(...args,"--type","table","--limit","4","--offset","2"));
    await withSummary(args,async summary=>{
      const original=await summary({});
      assert.deepEqual(original.stats,JSON.parse(JSON.stringify(graph.stats)));
      assert.equal(original.inventory.revision,viewer.revision);
      assert.deepEqual((await summary({type:"table",limit:4,offset:2})).inventory,cliSummary);
      assert.deepEqual(cliSummary.ids,graph.nodes.filter(n=>n.type==="table").slice(2,6).map(n=>n.id));
      assert.equal(cliSummary.nextOffset,6);
      for(const [type,title] of Object.entries(sections)){
        const all=ids(graph.nodes,type);
        const {inventory}=await summary({type});
        assert.deepEqual(inventory.ids.sort(),all,type);
        assert.deepEqual(ids(viewer.nodes,type),all,type);
        assert.equal(inventory.counts[type],all.length);
        assert.ok(md.split("\n").includes("- "+title+": "+all.length),title);
        assert.deepEqual(reportIds(md,title),all,title);
      }
      for(const risk of risks) assert.ok(md.includes("Object: `"+risk.nodeId+"`"));
      const del=graph.nodes.find(n=>n.id==="route:DELETE:/api/users/:id");
      assert.doesNotMatch([del.metadata.description,del.metadata.plainDescription].join(" "),/\b(deletes|removes|destroys)\b/i);
    });
  }
  assert.throws(()=>run(...args,"--type","tables"),/Unknown node type/);
  assert.throws(()=>run(...args,"--type","table","--offset","-2"),/offset/);
});

test("R06 · project scopes keep exact qualified IDs, including empty sets",async()=>{
  const {workspace}=await combined();
  const {graph}=await scanWorkspace({workspace});
  const args=["--workspace",workspace];
  const select=project=>JSON.parse(run(...args,"--project",project,"--type","route"));
  await withSummary(args,async summary=>{
    for(const project of ["gateway","absent"]){
      const out=select(project);
      assert.deepEqual((await summary({project,type:"route"})).inventory,out);
      assert.deepEqual(out.ids.sort(),ids(graph.nodes.filter(n=>n.metadata?.projectId===project),"route"));
      assert.equal(out.counts.route,out.ids.length);
      assert.equal(out.ids.length>0,project==="gateway");
    }
  });
});

test("R06 · multiline provider tokens have single-line, lossless IDs in the Markdown inventory",()=>{
  const id="provider:factory(\r\n  `type`\n)";
  const md=generateReport({nodes:[{id,type:"provider",label:"factory\n## Tables"}],
    stats:{totalNodes:1,totalEdges:0},project:{name:"Example",createdAt:"today",detectedStacks:[]}},[]);
  assert.deepEqual(reportIds(md,"Providers"),[id]);
  assert.equal(md.split("\n## Tables\n").length,2);
});
