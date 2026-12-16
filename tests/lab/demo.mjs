import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { p95, frame } from "./exercise.mjs";

// Local production build. A second visit in the same context may reuse assets.
export async function measureDemo(browser,url,step){
  const records=[];
  for(let i=0;i<20;i++){
    const page=await browser.newPage({locale:"ru-RU",viewport:{width:1280,height:720},reducedMotion:"reduce"});
    const errors=[];
    page.setDefaultTimeout(6000);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(new URL(r.url()).origin!==url)errors.push("outside demo");});
    try{
      for(const visit of ["cold","repeat"]){
        await page.goto(url);
        await page.getByRole("link",{name:"Explore demo"}).click();
        const node=page.locator(".node").last();
        await node.click();
        await page.locator(".summary h3").getByText(step.label,{exact:true}).waitFor();
        await page.evaluate(frame);
        assert.equal(await node.getAttribute("aria-pressed"),"true");
        const {first,paint}=await page.evaluate(()=>({
          first:performance.now(),
          paint:performance.getEntriesByName("first-contentful-paint")[0]?.startTime,
        }));
        assert.ok(paint>0 && first>paint);
        const full=page.getByRole("link",{name:"Full viewer"});
        await full.click();
        const line=page.locator('.line.current[data-line="'+step.line+'"] code');
        await line.waitFor();
        await page.evaluate(frame);
        const code=await page.evaluate(()=>performance.now());
        assert.equal(await line.textContent(),step.code.split("\n")[step.line-step.first]);
        assert.deepEqual(errors,[]);
        records.push({visit,paint,first,code});
      }
    }finally{await page.close();}
  }
  await mkdir("outputs/measurements",{recursive:true});
  await writeFile("outputs/measurements/a49-demo.json",JSON.stringify(records));
  for(const visit of ["cold","repeat"]){
    const rows=records.filter(r=>r.visit===visit);
    console.log("Site",visit,rows.length,["paint","first","code"].map(k=>[k,Math.ceil(p95(rows.map(r=>r[k])))]));
  }
}
