// Retained browser resources after repeated visits in the same document.
// Only the generated public fixture is inspected. No private report paths.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { scanWorkspace } from "../../dist/index.js";
import { impactSystem } from "../fixtures/impact-system.mjs";
import { frame } from "./exercise.mjs";

const {graph,outputPath}=await scanWorkspace(await impactSystem());
const field=graph.nodes.find(n=>n.type==="rpc_field"&&n.label==="Page.title").id;
const method=graph.nodes.find(n=>n.id==="cms::method:PublishController.persist");
const screens=[
  [{tab:"map",project:"gateway"},".topo-chart .atlas-core"],
  [{tab:"path",trace:"1",from:"gateway::route:GET:/pages"},".journey-scene .react-flow__node"],
  [{tab:"data",root:"storage::table:User",project:"storage"},".db-scene .db-card"],
  [{tab:"all",id:field,impact:"1"},".ia-proof"],
  [{tab:"all",id:method.id,line:String(method.sourceLocation.startLine)},".lib-code .highlight"],
  [{tab:"home"},".lib-wire"],
];
const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});
try {
  const page=await browser.newPage({locale:"ru-RU",viewport:{width:1280,height:720},offline:true});
  const cdp=await page.context().newCDPSession(page);
  const host=await browser.newBrowserCDPSession();
  const rendererRss=async()=>{
    if(process.platform!=="linux")return;
    const {processInfo}=await host.send("SystemInfo.getProcessInfo");
    const renderers=processInfo.filter(p=>p.type==="renderer");
    const memory=await Promise.all(renderers.map(async ({id})=>{
      const status=await readFile("/proc/"+id+"/status","utf8").catch(()=>"");
      return Number(status.match(/^VmRSS:\s+(\d+) kB/m)?.[1]);
    }));
    if(memory.length && memory.every(Number.isFinite))return Math.round(memory.reduce((a,b)=>a+b,0)/1024);
  };
  const errors=[],requests=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{
    if(!r.url().startsWith("file:"))errors.push("external request");
    if(r.url().includes("method-data"))requests.push(r.url());
  });
  await cdp.send("Performance.enable");
  await page.goto(pathToFileURL(resolve(outputPath,"viewer/system.html")).href);
  await page.locator(".lib-wire").waitFor();
  const counters=async round=>{
    // Compare the same settled overview with the same service in memory.
    await page.waitForTimeout(250);
    await cdp.send("HeapProfiler.collectGarbage");
    const dom=await cdp.send("Memory.getDOMCounters");
    const heap=await cdp.send("Runtime.getHeapUsage");
    const cpu=async()=> (await cdp.send("Performance.getMetrics")).metrics.find(m=>m.name==="ScriptDuration").value;
    const start=await cpu();
    await page.waitForTimeout(500);
    const idleScriptMs=Math.round((await cpu()-start)*1000);
    return {round,...dom,rendererRssMiB:await rendererRss(),idleScriptMs,heapMiB:Math.round(heap.usedSize/1048576*10)/10};
  };
  const rounds=[],resources=[];
  for(let i=1;i<=21;i++){
    const durations=[];
    for(const [params,selector] of screens){
      durations.push(await page.evaluate(async ({params,selector})=>{
        const start=performance.now();
        location.hash=new URLSearchParams(params).toString();
        do {
          await new Promise(requestAnimationFrame);
          const el=document.querySelector(selector);
          if(el?.getBoundingClientRect().width){
            await new Promise(requestAnimationFrame);
            return Math.ceil(performance.now()-start);
          }
        }while(performance.now()-start<5000);
        throw new Error("Missing "+selector);
      },{params,selector}));
    }
    await page.evaluate(frame);
    assert.equal(await page.locator(".react-flow, .lib-code, .ia-proof").count(),0);
    rounds.push(durations);
    if(i===1 || i===11 || i===21)resources.push(await counters(i));
  }
  assert.deepEqual(errors,[]);
  assert.equal(requests.length,1);
  const results={nodes:graph.nodes.length,edges:graph.edges.length,screens:screens.map(([p])=>p.tab),rounds,resources};
  await mkdir("outputs/measurements",{recursive:true});
  await writeFile("outputs/measurements/session.json",JSON.stringify(results));
  console.log(JSON.stringify(results));
} finally {await browser.close();}
