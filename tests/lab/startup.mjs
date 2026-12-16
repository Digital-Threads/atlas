// Real generated exports. Run against the previous build with --baseline,
// and after rebuilding with the same workload. Times share a navigation origin.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { serveViewer } from "../../dist/index.js";
import { prepare } from "./workload.mjs";
import { p95 } from "./exercise.mjs";

const baseline=process.argv.includes("--baseline");
const trace=process.argv.includes("--trace");
const n=process.argv.includes("--series")?20:trace?1:3;
const output=resolve("outputs/measurements");
await mkdir(output,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});

async function measure(url,mode,count,scene) {
  const page=await browser.newPage({locale:"ru-RU",offline:mode==="file",viewport:{width:1280,height:720},reducedMotion:"reduce"});
  const errors=[];
  page.setDefaultTimeout(7000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(!r.url().startsWith(url))errors.push("unexpected request");});
  if(trace)await page.context().tracing.start({screenshots:true,snapshots:true});
  try{
    await page.addInitScript(()=>{
      const time=window.timeline={};
      const visible=el=>el && el.getBoundingClientRect().width>0;
      new MutationObserver((_,observer)=>{
        if(!time.search && document.querySelector(".lib-top input"))time.search=performance.now();
        if(!time.home && document.querySelector(".lib-stats"))time.home=performance.now();
        if(time.home)observer.disconnect();
      }).observe(document,{childList:true,subtree:true});
      document.addEventListener("load",e=>{
        if(e.target.src?.endsWith("/catalog-data.js"))time.ready=performance.now();
      },true);
      window.painted=async test=>{
        const start=performance.now();
        do{
          await new Promise(requestAnimationFrame);
          if(test(visible)){
            await new Promise(requestAnimationFrame);
            if(test(visible))return performance.now();
          }
        }while(performance.now()-start<6000);
        throw new Error("No stable result");
      };
    });
    await page.goto(url+"system.html",{waitUntil:"commit"});
    await page.locator(".lib-stats .btn").first().waitFor();
    const values=await page.evaluate(async ({scene,count})=>{
      const t=window.timeline,paint=window.painted;
      const btn=document.querySelector(".lib-stats .btn");
      t.overview=await paint(visible=>visible(btn));
      if(scene){
        const pressed=performance.now();
        const layout=new MutationObserver((_,observer)=>{
          if(!document.querySelector(".density-grid"))return;
          observer.disconnect();
          const commit=performance.now();
          t.build=commit-pressed;
          document.querySelector(".density-board").getBoundingClientRect();
          t.layout=performance.now()-commit;
        });
        layout.observe(document.body,{childList:true,subtree:true});
        document.querySelector(".lib-density-open").click();
        t.scene=await paint(()=>document.querySelectorAll(".density-cell").length===250);
        t.draw=t.scene-pressed-t.build-t.layout;
        const cells=[...document.querySelectorAll(".density-cell")];
        if(new Set(cells.map(el=>el.dataset.id)).size!==250)throw new Error("duplicate nodes");
        for(const el of cells){
          const r=el.getBoundingClientRect();
          if(r.x<0||r.y<0||r.right>innerWidth||r.bottom>innerHeight||r.width<24||r.height<24||
            !el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))throw new Error("hidden target "+el.dataset.id+" "+JSON.stringify(r));
        }
        const choices=[249,2,123,75,180],selections=[];
        for(const i of choices){
          const target=cells[i];
          const start=performance.now();
          target.click();
          const finish=await paint(visible=>{
            const info=document.querySelector(".density-inspector");
            return visible(info)&&info.dataset.id===target.dataset.id&&target.getAttribute("aria-pressed")==="true";
          });
          if(i===249)t.first=finish;
          selections.push(finish-start);
        }
        t.selections=selections;
        const input=document.querySelector(".lib-top input");
        const setValue=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set;
        t.filters=[];
        for(let i=1;i<=5;i++){
          input.focus();
          const start=performance.now();
          setValue.call(input,"SampleService"+(count-i));
          input.dispatchEvent(new Event("input",{bubbles:true}));
          const finish=await paint(visible=>{
            const cell=document.querySelector('.density-cell[aria-pressed="true"]');
            return visible(cell)&&cell.dataset.id==="service:"+(count-i);
          });
          t.filters.push(finish-start);
        }
        document.querySelector(".density-controls button").click();
        await paint(visible=>visible(document.querySelector(".lib-density-open")));
        const again=performance.now();
        document.querySelector(".lib-density-open").click();
        t.reopen=await paint(()=>document.querySelectorAll(".density-cell").length===250)-again;
      }else{
        btn.click();
        t.first=await paint(visible=>visible(document.querySelector(".lib-results [data-id]")));
      }
      const resource=performance.getEntriesByType("resource").find(e=>e.name.endsWith("/catalog-data.js"));
      if(resource){
        t.request=resource.startTime;
        t.transfer=resource.responseEnd-resource.startTime;
        t.evaluate=t.ready-resource.responseEnd;
      }
      for(const e of performance.getEntriesByType("measure")){
        if(e.name.startsWith("atlas:"))t[e.name.slice(6)]=e.duration;
      }
      return t;
    },{scene,count});
    const cdp=await page.context().newCDPSession(page);
    values.heapMiB=(await cdp.send("Runtime.getHeapUsage")).usedSize/1048576;
    assert.ok(values.ready>0 && values.home>0 && values.search>0);
    if(!baseline)assert.ok(values.index>=0);
    if(scene)assert.ok(values.layout>=0);
    assert.deepEqual(errors,[]);
    return values;
  }finally{
    if(trace)await page.context().tracing.stop({path:resolve(output,"a49-"+count+"-"+mode+"-"+(scene?"scene":"overview")+".zip")});
    await page.close();
  }
}

try{
  for(const multi of [false,true]){
    const {dir,count}=await prepare(multi);
    const data=await readFile(resolve(dir,"catalog-data.js"),"utf8");
    const {nodes,edges}=JSON.parse(JSON.parse(data.slice(data.indexOf("(")+1,data.lastIndexOf(")"))));
    assert.equal(nodes.length,count);
    assert.equal(edges.length,multi?100000:10000);
    const hash=createHash("sha256").update(JSON.stringify([nodes,edges])).digest("hex");
    console.log(browser.version(),count,"catalog bytes",Buffer.byteLength(data),"viewer JS bytes",(await stat(resolve(dir,"flow.js"))).size,"input",hash);
    const server=await serveViewer(dir,0);
    try{
      for(const scene of baseline?[false]:[false,true])for(const mode of ["file","http"]){
        const base=mode==="file"?pathToFileURL(dir+"/").href:"http://127.0.0.1:"+server.address().port+"/";
        const timings={};
        for(let i=0;i<n;i++){
          const values=await measure(base,mode,count,scene);
          for(const [k,v] of Object.entries(values))(timings[k]??=[]).push(...[v].flat().map(x=>Math.round(x*1000)/1000));
        }
        const name=["a49",baseline?"before":"after",count,mode,scene?"scene":"overview"].join("-");
        if(n===20)await writeFile(resolve(output,name+".json"),JSON.stringify(timings));
        console.log(name,n,JSON.stringify(Object.fromEntries(Object.entries(timings).map(([k,v])=>[k,Math.ceil(p95([...v]))]))));
      }
    }finally{server.close();}
  }
}finally{await browser.close();}
