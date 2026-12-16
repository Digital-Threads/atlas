import { accessibility, paletteContrast } from "./accessibility.mjs";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { scanSource } from "./fixtures/scan-source.mjs";
import { frame } from "./lab/exercise.mjs";

const out=resolve("outputs/browser");
await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});
const base=pathToFileURL(resolve("public/demo/flow.html")).href+"#route=route:POST:/api/users&step=0";
const long="RequestWithAnUnusuallyLongName".repeat(4);
const {outputPath}=await scanSource({"src/main.ts":`import {Controller,Get} from "@nestjs/common";
@Controller("`+long+`") class `+long+`Controller {
 @Get("preview") preview() { return 1; }
}`});
try {
  // 640 × 360 also covers the CSS viewport of 1280 × 720 at 200%.
  for (const [width,height] of [[360,800],[390,844],[768,1024],[1024,768],[640,360],[1280,720]]) {
    const page=await browser.newPage({locale:"ru-RU",offline:true,reducedMotion:"reduce",viewport:{width,height}});
    page.setDefaultTimeout(4000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(!r.url().startsWith("file:"))errors.push(r.url());});
    const key=k=>page.keyboard.press(k);
    const button=name=>page.getByRole("button",{name,exact:true});
    const tabTo=async target=>{
      await target.waitFor();
      for(let i=0;i<90;i++){
        if(await target.evaluate(el=>el===document.activeElement)) {
          await page.evaluate(frame);
          assert.ok(await target.evaluate(el=>{
            const r=el.getBoundingClientRect();
            return el.matches(":focus-visible") && r.height>0 && r.bottom>0 && r.top<innerHeight;
          }),"Invisible focus "+await target.textContent());
          return;
        }
        await key("Tab");
      }
      throw new Error("No tab path to "+await target.textContent());
    };
    const activate=async target=>{ await tabTo(target); await key("Enter"); };
    const fit=async()=>{
      await page.evaluate(frame);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),page.viewportSize().width);
      assert.deepEqual(await page.locator(".steps:visible,aside:visible,.lib-detail:visible,.db-panel:visible,.results:visible").evaluateAll(els=>
        els.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className)),[]);
    };
    try {
      await page.goto(base);
      await page.locator(".steps").waitFor();
      if([390,1280].includes(width)) await accessibility(page,"Request "+width);
      if(width===1280)await paletteContrast(page);
      if(width<=1160)assert.equal(await page.locator(".react-flow__node").count(),0);
      await activate(button("Поиск маршрута"));
      await key("Escape");
      await page.waitForFunction(()=>document.activeElement.matches(".search"));
      await key("Control+k");
      const field=page.getByRole("searchbox",{name:"Найти маршрут"});
      await field.waitFor();
      if(width<500)await page.setViewportSize({width,height:height-365});
      await page.keyboard.type("unknown");
      await page.locator(".results p").waitFor();
      await key("Control+a");await page.keyboard.type("POST /api/users");
      await page.locator(".results .hit").waitFor();
      assert.match(await page.locator("dialog .sr-only[role=status]").textContent(),/Маршрут 1 из \d+\. POST \/api\/users/);
      await fit();
      assert.ok(await field.evaluate(el=>el===document.activeElement && el.getBoundingClientRect().bottom<=innerHeight));
      await key("Enter");
      await page.setViewportSize({width,height});
      const current=page.locator('.steps [aria-current="step"]');
      await tabTo(current);
      for(let i=0;i<5;i++)await key("ArrowDown");
      await page.locator(".current[data-line='12']").waitFor();
      assert.ok(await current.evaluate(el=>el===document.activeElement));
      assert.match(await page.locator(".transport [role=status]").innerText(),/User\. Предположение\. src\/users\.service\.ts, строка 12/);
      if(width===768 || width===1024){
        await page.setViewportSize({width:height,height:width});
        await fit();
        assert.match(await current.innerText(),/User/);
        await page.setViewportSize({width,height});
      }
      await fit();
      await activate(button("Связи и влияние"));
      await activate(button("Что затронет"));
      await page.getByRole("region",{name:"Анализ влияния"}).waitFor();
      await fit();
      if([390,1280].includes(width))await accessibility(page,"Impact "+width);
      await key("Control+k");
      await page.keyboard.type("UsersService.create");
      await page.locator('.lib-results button[data-id="method:UsersService.create"]').waitFor();
      await key("ArrowDown");await key("Enter");
      await page.locator(".lib-detail").waitFor();
      await activate(button("К списку"));
      await page.waitForFunction(()=>document.activeElement.dataset.id==="method:UsersService.create");
      await key("Escape");
      await current.waitFor();
      assert.match(await current.innerText(),/User/);
      await activate(button("Обзор системы"));
      await activate(page.locator(".lib-stats button").filter({hasText:"Таблицы"}));
      await activate(button("Выбрать таблицу"));
      await page.getByLabel("Найти таблицу").waitFor();
      await page.keyboard.type("table:profiles");
      assert.match(await page.locator(".db-picker [role=status]").textContent(),/1 из 12\. public\.profiles · SQL/);
      await key("Enter");
      await page.locator(".db-panel h2").filter({hasText:"profiles"}).waitFor();
      const pick=button("Выбрать таблицу");
      assert.ok(await pick.evaluate(el=>document.activeElement===el));
      assert.equal(await page.locator(".db-screen > [role=status]").textContent(),
        "Таблица public.profiles · SQL. Связь 1 из 2. Исходящая. Внешний ключ. public.users.");
      await fit();
      await page.goBack();
      await page.waitForFunction(()=>!location.hash.includes("table%3Aprofiles"));
      if(width===390)await page.emulateMedia({forcedColors:"active"});
      await page.goto(pathToFileURL(resolve(outputPath,"viewer/flow.html")).href);
      await activate(button("Поиск маршрута"));
      await page.locator(".results .hit").waitFor();
      await fit();
      assert.equal(await page.evaluate(()=>document.getAnimations().filter(a=>a.playState==="running").length),0);
      assert.deepEqual(errors,[]);
      console.log(width,"keyboard, focus, source, impact, return, schema, long labels");
    } catch (error) {
      await page.screenshot({path:resolve(out,"keyboard-error.png")});
      console.error(width,await page.evaluate(()=>document.activeElement.outerHTML.slice(0,150)));
      throw error;
    } finally { await page.close(); }
  }
} finally { await browser.close(); }
