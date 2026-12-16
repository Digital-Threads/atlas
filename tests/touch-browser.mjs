// Check actual touch hit boxes in the local viewer, including tablet widths.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { frame } from "./lab/exercise.mjs";

const out=resolve("outputs/browser");
await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});
try{
  for(const [width,height] of [[360,800],[390,844],[768,1024],[1024,768]]){
    const page=await browser.newPage({locale:"ru-RU",isMobile:true,hasTouch:true,viewport:{width,height},deviceScaleFactor:1,
      offline:true,reducedMotion:"reduce"});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(!r.url().startsWith("file:"))errors.push("Remote request");});
    const button=name=>page.getByRole("button",{name,exact:true});
    let count=0;
    async function check(label){
      await page.evaluate(frame);
      const {small,controls,actual,scroll}=await page.evaluate(()=>{
        const root=document.querySelector("dialog[open] dialog[open]")??document.querySelector("dialog[open]")??document;
        const small=[];
        let controls=0;
        for(const el of root.querySelectorAll("button,a,select,summary,input")){
          const r=el.getBoundingClientRect();
          if(el.disabled || getComputedStyle(el).visibility!=="visible" || !r.width || !r.height ||
            r.bottom<=0 || r.top>=innerHeight || r.x>=innerWidth || r.right<=0)continue;
          controls++;
          if(r.width<44 || r.height<44)small.push([el.className,el.getAttribute("aria-label")??el.innerText.slice(0,32),r.width,r.height]);
        }
        return {small,controls,actual:innerWidth,scroll:document.documentElement.scrollWidth};
      });
      assert.equal(actual,page.viewportSize().width,label);
      assert.equal(scroll,actual,label);
      assert.deepEqual(small,[],label+" at "+actual);
      assert.ok(controls>0);
      count+=controls;
    }
    const shot=name=>page.screenshot({path:resolve(out,"touch-"+name+"-"+width+".png")});
    const enter=async(field,value)=>{
      await field.tap();
      await page.setViewportSize({width,height:height-350});
      await field.fill(value);
      await check("Reduced height");
      assert.ok(await field.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return el===document.activeElement && r.top>=0 && r.bottom<=innerHeight && el===document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
      }));
    };
    try{
      await page.goto(pathToFileURL(resolve("public/demo/flow.html")).href+"#route=route:POST:/api/users&step=0");
      await page.locator(".steps").waitFor();
      await check("Request");
      assert.ok(await page.locator("header .search span").evaluate(el=>el.scrollWidth<=el.clientWidth));
      assert.ok(await page.locator(".catalog-trigger").evaluate(el=>{
        const b=el.getBoundingClientRect(),icon=el.querySelector("svg").getBoundingClientRect();
        return icon.left>=b.left && icon.right<=b.right;
      }));
      await button("Поиск маршрута").tap();
      await check("Route picker");
      await enter(page.getByRole("searchbox"),"POST /api/users");
      await page.locator(".hit").first().tap();
      await page.setViewportSize({width,height});
      await page.locator(".steps button").last().tap();
      const line=page.locator(".current[data-line='12']");
      await line.waitFor();
      await check("Source");
      assert.ok(await line.evaluate(el=>{
        const r=el.getBoundingClientRect();
        return r.top>=0 && r.bottom<=innerHeight && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      }));
      await shot("source");
      if(width>=768){
        await page.setViewportSize({width:height,height:width});
        await check("Rotation");
        assert.match(await page.locator('.steps [aria-current="step"]').innerText(),/User/);
        await line.waitFor();
        await page.setViewportSize({width,height});
      }
      await button("Связи и влияние").tap();
      await button("Что затронет").waitFor();
      await check("Card");
      await button("Что затронет").tap();
      await page.locator(".ia-counts").waitFor();
      await check("Impact");
      await button("Закрыть обзор").tap();
      await line.waitFor();
      await button("Обзор системы").tap();
      await page.locator(".lib-stats").waitFor();
      await check("Overview");
      await page.locator(".lib-stats button").filter({hasText:"Таблицы"}).tap();
      await page.locator(".db-panel").waitFor();
      await check("Schema");
      await button("Выбрать таблицу").tap();
      await check("Table picker");
      await enter(page.getByLabel("Найти таблицу"),"table:profiles");
      const choice=page.locator(".db-picker .point-list button").first();
      await choice.tap();
      await page.setViewportSize({width,height});
      await page.locator(".db-panel h2").filter({hasText:"profiles"}).waitFor();
      await check("Selected table");
      await shot("schema");
      if(width>=768) {
        const status=page.locator(".db-screen > [role=status]");
        const selected=await status.textContent();
        await page.setViewportSize({width:height,height:width});
        await check("Schema rotation");
        assert.equal(await status.textContent(),selected);
        await page.locator(".db-panel h2").filter({hasText:"profiles"}).waitFor();
        await page.setViewportSize({width,height});
      }
      await page.goBack();
      await page.waitForFunction(()=>!location.hash.includes("table%3Aprofiles"));
      assert.deepEqual(errors,[]);
      console.log("Touch",width,"controls across states",count,"source, Impact, table and Back passed");
    }catch(error){
      await shot("failure");
      throw error;
    }finally{await page.close();}
  }
}finally{await browser.close();}
