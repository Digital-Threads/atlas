import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { queryInventory } from "../dist/index.js";
import { readCatalog } from "./fixtures/offline.mjs";

export const sections={table:"Tables",entity:"Entities",model:"Models",service:"Services",provider:"Providers",
  package:"Packages",library:"Libraries",external_api:"External APIs",risk:"Risks",route:"Routes",
  module:"Modules",controller:"Controllers",graphql_operation:"GraphQL operations",index:"Indexes",constraint:"Constraints",
  schema:"Schemas",migration:"Migrations",scheduled_job:"Scheduled Jobs",deployment:"Deployments"};

export function reportIds(md,title) {
  const part=md.split("\n## "+title+"\n")[1]?.split("\n## ")[0];
  assert.ok(part!==undefined,title);
  return [...part.matchAll(/ · ID( \(JSON\))? `([^`\n]+)`$/gm)].map(m=>m[1]?JSON.parse(m[2]):m[2]).sort();
}

async function check(output) {
  const graph=JSON.parse(await readFile(resolve(output,"graph.json"),"utf8"));
  const catalog=await readCatalog(output);
  const md=await readFile(resolve(output,"report.md"),"utf8");
  const inventory=queryInventory(graph);
  assert.ok(inventory.revision===catalog.revision && md.includes("Snapshot: `"+catalog.revision+"`"));
  for(const [type,title] of Object.entries(sections)){
    const expected=graph.nodes.filter(n=>n.type===type).map(n=>n.id).sort();
    const visible=catalog.nodes.filter(n=>n.type===type).map(n=>n.id).sort();
    const pages=[];
    let offset=0;
    do {
      const result=queryInventory(graph,{type,offset});
      pages.push(...result.ids);
      offset=result.nextOffset;
    } while(offset!==null);
    assert.equal(inventory.counts[type],expected.length,type);
    assert.ok(md.includes("\n- "+title+": "+expected.length+"\n"),title);
    for(const values of [visible,reportIds(md,title),pages.sort()]){
      // Retain only aggregate diagnostics when working with private snapshots.
      assert.ok(values.length===expected.length && values.every((id,i)=>id===expected[i]),type+" inventory mismatch");
    }
  }
  console.log("R06",Object.keys(sections).length,"types verified,",inventory.total,"nodes");
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  for(const output of process.argv.slice(2)) await check(output);
}
