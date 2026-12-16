// Caller-provided local snapshots only. Never log private symbols, paths or code.
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {chromium} from "playwright";
import {getImpact,indexCatalog} from "../dist/index.js";
import {readCatalog} from "./fixtures/offline.mjs";

if (process.argv.length<3) throw new Error("Pass one or more snapshot directories");
const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});
try {
  for (const [i,dir] of process.argv.slice(2).entries()) {
    const data=await readCatalog(dir);
    const index=indexCatalog(data);
    const fields=data.nodes.filter(n=>n.type==="rpc_field");
    const tests=data.edges.filter(e=>e.type==="tests");
    const calls=tests.filter(e=>e.testSites?.some(site=>site.basis==="call"));
    const targets=[...new Set(calls.map(e=>e.to))];
    let links=0;
    for (const field of fields) {
      const impact=getImpact(index,field.id);
      if (data.incomplete) assert.ok(impact.status==="partial");
      if (impact.paths.length) links++;
    }
    const picks=calls.filter((_,j)=>j%Math.max(1,Math.floor(calls.length/30))===0).slice(0,30);
    for(const edge of picks){
      const result=getImpact(index,edge.to);
      assert.ok(result.tests.some(t=>t.id===edge.from && t.execution==="unverified" &&
        t.evidence.some(site=>site.edgeId===edge.id && site.basis==="call" && site.line>0)));
    }
    const page=await browser.newPage({locale:"ru-RU",offline:true,reducedMotion:"reduce",viewport:{width:390,height:844}});
    page.setDefaultTimeout(8000);
    let errors=0;
    page.on("pageerror",()=>errors++);
    page.on("request",r=>{if(!r.url().startsWith("file:"))errors++;});
    const panel=page.locator(".lib-detail");
    const open=async (id,review)=>{
      await page.goto("about:blank");
      await page.goto(pathToFileURL(resolve(dir,"viewer/index.html")).href+"#"+
        new URLSearchParams({id,tab:"all",impact:"1",review}));
      await panel.locator(".ia").waitFor();
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    };
    await open(picks[0].to,"tests");
    await panel.locator(".ia-test").first().waitFor();
    assert.ok(await panel.locator(".ia-test").count()===getImpact(index,picks[0].to).tests.length);
    if(fields.length){
      await open(fields[0].id,"");
      if (!links) await panel.locator(".ia-empty").waitFor();
      if (data.incomplete) await panel.locator(".ia-note").waitFor();
    }
    await page.close();
    assert.equal(errors,0);
    console.log("Snapshot",i+1,{fields:fields.length,withConsumers:links,files:new Set(tests.map(e=>e.from)).size,
      methods:targets.length,sampled:picks.length,errors});
  }
} catch {
  console.error("Impact verification failed. Inspect locally without exporting snapshot contents.");
  process.exitCode=1;
} finally {await browser.close();}
