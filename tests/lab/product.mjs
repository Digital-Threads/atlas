// Exercise the production viewer with a real 40-step scan and deterministic
// extra catalog objects. These are browser workloads, not scanner throughput.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { serveViewer } from "../../dist/index.js";
import { prepare, routeId } from "./workload.mjs";
import { inspectServices, openMap } from "./service.mjs";
import { p95,frame } from "./exercise.mjs";

const series=process.argv.includes("--series");
const trace=process.argv.includes("--trace");
const pan=process.argv.includes("--pan");
const repeat=series?20:trace?1:3, actions=series?100:3*repeat;
const motion=process.argv.includes("--motion")?"no-preference":"reduce";
await mkdir("outputs/measurements",{recursive:true});
const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});

async function exercise(url,count,offline,services) {
  const page=await browser.newPage({locale:"ru-RU",viewport:{width:1280,height:720},offline,reducedMotion:motion});
  page.setDefaultTimeout(7000);
  if(trace)await page.context().tracing.start({screenshots:true,snapshots:true});
  const errors=[];
  const methods=[];
  page.on("request",request=>{
    if(!request.url().startsWith(url))errors.push("nonlocal request");
    if(request.url().includes("method-data"))methods.push(request.url());
  });
  page.on("pageerror",e=>errors.push(e.message));
  const cdp=await page.context().newCDPSession(page);
  const heap=async()=>Math.ceil((await cdp.send("Runtime.getHeapUsage")).usedSize/1048576);
  try {
    await page.goto(url+"system.html");
    const map=services?[await openMap(page)]:[];
    if(services)await page.evaluate(()=>location.hash="tab=home");
    const metric=page.locator(".lib-stats button").first();
    await metric.waitFor();
    await metric.press("Enter");
    await page.locator(".lib-results [data-id]").first().waitFor();
    await page.evaluate(frame);
    const open=await page.evaluate(()=>Math.ceil(performance.now()));
    const initial=await heap();
    const search=[],detail=[],select=[],expand=[],movement=[],dragFrames=[];
    for(let i=0;i<actions/repeat;i++){
      const idx=count-1-i;
      const timings=await page.evaluate(async idx=>{
        const input=document.querySelector(".lib-top input");
        const wait=async condition=>{
          const start=performance.now();
          do{
            await new Promise(requestAnimationFrame);
            if(performance.now()-start>5000)throw new Error("Visible result timed out");
          }while(!condition());
          await new Promise(requestAnimationFrame);
        };
        input.focus();
        const start=performance.now();
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,"SampleService"+idx);
        input.dispatchEvent(new Event("input",{bubbles:true}));
        const target=()=>document.querySelector('.lib-results button[data-id="service:'+idx+'"]');
        await wait(()=>target()?.getBoundingClientRect().width);
        const ready=performance.now();
        target().click();
        await wait(()=>document.querySelector(".lib-detail")?.innerText.includes("SampleService"+idx));
        return [ready-start,performance.now()-ready];
      },idx);
      search.push(timings[0]); detail.push(timings[1]);
    }
    assert.equal(methods.length,0);
    const remote=services?await inspectServices(page,services):{};
    if(services){
      assert.equal(methods.length,services.length);
      assert.equal(new Set(methods).size,methods.length);
    }
    if(count===5000){
      const route=type=>url+"flow.html#"+new URLSearchParams({route:routeId(type),step:"1"});
      await page.goto(route("linear"));
      await page.locator(".react-flow__node.selected").waitFor();
      await page.evaluate(frame);
      for(let i=0;i<actions/repeat;i++){
        select.push(await page.evaluate(async step=>{
          const start=performance.now();
          const button=document.querySelectorAll(".steps button")[step];
          button.click();
          while(true){
            await new Promise(requestAnimationFrame);
            if(performance.now()-start>5000)throw new Error("Selection timed out");
            const card=document.querySelector(".react-flow__node.selected");
            const r=card?.getBoundingClientRect();
            if(button.getAttribute("aria-current")==="step" && card?.dataset.id===String(step) &&
              card.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) &&
              document.querySelector(".line.current")?.textContent.includes("step"+(step-2)+"("))break;
          }
          await new Promise(requestAnimationFrame);
          return performance.now()-start;
        },2+(i*11)%38));
        expand.push(await page.evaluate(async hash=>{
          const start=performance.now();
          location.hash=hash;
          let last="";
          while(performance.now()-start<5000) {
            await new Promise(requestAnimationFrame);
            const card=document.querySelector(".react-flow__node.selected");
            const r=card?.getBoundingClientRect();
            const nodes=document.querySelectorAll(".react-flow__node");
            const pos=r && [r.x,r.y].join();
            if(nodes.length===40 && card?.dataset.id==="1" && document.querySelector(".route").textContent.includes("/fan")
              && nodes[2].textContent.includes("end0") && pos===last && card.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)))return performance.now()-start;
            last=pos;
          }
          throw new Error("Fan-out did not settle");
        },new URL(route("fan")).hash));
        await page.evaluate(hash=>location.hash=hash,new URL(route("linear")).hash);
        await page.locator(".route").filter({hasText:"/linear"}).waitFor();
        await page.evaluate(frame);
      }
      if(run===0 && process.argv.includes("--playback")){
        const steps=page.locator(".steps button");
        const current=()=>page.locator('.steps button[aria-current="step"]');
        for(const type of ["linear","fan"]){
          await page.goto(route(type));
          await page.locator(".route").filter({hasText:"/"+type}).waitFor();
          await steps.nth(1).click();
          assert.equal(await steps.count(),40);
          await page.getByRole("button",{name:"Пройти",exact:true}).click();
          await page.locator('.react-flow__node.selected[data-id="2"]').waitFor();
          await page.getByRole("button",{name:"Пауза",exact:true}).click();
          const selected=await current().innerText();
          // Wait past the 1900 ms playback interval to catch an uncleared timer.
          await page.waitForTimeout(2100);
          assert.equal(await current().innerText(),selected);
          assert.equal(await steps.nth(2).getAttribute("aria-current"),"step");
          assert.equal(await page.locator(".react-flow__node.selected").getAttribute("data-id"),"2");
        }
        console.log("Playback and pause",offline?"file":"http",motion);
      }
      if((series || pan) && run<3){
        const reset=page.getByRole("button",{name:"Исходный масштаб",exact:true});
        await page.getByRole("button",{name:"Увеличить",exact:true}).click();
        await reset.filter({hasText:"120%"}).waitFor();
        await reset.click();
        await reset.filter({hasText:"100%"}).waitFor();
        await page.evaluate(frame);
        const surface=await page.locator(".surface").boundingBox();
        const x=surface.x+surface.width-24,y=surface.y+surface.height/2;
        await page.mouse.move(x,y);
        await page.mouse.down();
        await page.evaluate(()=>{
          const viewport=document.querySelector(".react-flow__viewport");
          window.samples=[];
          let prev,position;
          function observe(t){
            const next=viewport.style.transform;
            if(prev && next!==position)window.samples.push(t-prev);
            if(next!==position){position=next;prev=t;}
            window.frame=requestAnimationFrame(observe);
          }
          window.frame=requestAnimationFrame(observe);
        });
        const t=performance.now();
        // A vertical sine pauses at every reversal after pixel rounding.
        // Keep the cursor moving even at the extremes of either axis.
        while(performance.now()-t<10000){
          const a=(performance.now()-t)/360;
          await page.mouse.move(x+90*(Math.cos(a)-1),y+90*Math.sin(a));
        }
        await page.mouse.up();
        movement.push(...await page.evaluate(()=>{cancelAnimationFrame(window.frame);return window.samples;}));
        assert.ok(movement.length>60 && movement.reduce((sum,v)=>sum+v,0)>9800);
        dragFrames.push(movement.length);
      }
    }
    assert.deepEqual(errors,[]);
    return {map,...remote,open:[open],initialMiB:[initial],endMiB:[await heap()],search,detail,select,expand,movement,dragFrames};
  } finally {
    if(trace)await page.context().tracing.stop({path:"outputs/measurements/"+count+"-"+(offline?"file":"http")+"-trace.zip"});
    await page.close();
  }
}
let run=0;
try {
  for(const multi of process.argv.includes("--workspace")?[true]:pan || process.argv.includes("--single")?[false]:[false,true]){
    const {dir,count,services}=await prepare(multi);
    const server=await serveViewer(dir,0);
    try {
      for(const offline of [true,false]){
        const data={};
        for(run=0;run<repeat;run++){
          const result=await exercise(offline?pathToFileURL(dir+"/").href:"http://127.0.0.1:"+server.address().port+"/",count,offline,services);
          for(const [name,values] of Object.entries(result))if(values.length)(data[name]??=[]).push(...values);
        }
        if(series || pan){
          const name=count+"-"+(offline?"file":"http")+(motion==="reduce"?"":"-motion")+(pan?"-pan":"");
          await writeFile("outputs/measurements/"+name+".json",JSON.stringify(data));
        }
        console.log(JSON.stringify({count,motion,mode:offline?"file":"http",dragFrames:data.dragFrames,
          longestFrame:data.movement && Math.max(...data.movement),p95:Object.fromEntries(
          Object.entries(data).filter(([name])=>name!=="dragFrames").map(([name,values])=>[name,[values.length,Math.ceil(p95([...values]))]]))}));
      }
    } finally {server.close();}
  }
} finally { await browser.close(); }
