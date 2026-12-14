import { checkSystem } from "./check-system.mjs";
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { scanWorkspace, serveViewer } from "../dist/index.js";
import { systemDemo } from "./fixtures/system.mjs";

export async function checkQuality(browser,out) {
  await mkdir(out,{recursive:true});
  const {workspace}=await systemDemo();
  const {outputPath,risks}=await scanWorkspace({workspace});
  const viewer=resolve(outputPath,"viewer");
  const server=await serveViewer(viewer,0);
  const host="http://127.0.0.1:"+server.address().port+"/";
  try {
    await checkSystem(browser,out,viewer,host);
    for(const width of [1280,390,360,768,1024,1440]) {
      const mobile=width<=800;
      const offline=width!==1024 && width!==1440;
      const page=await browser.newPage({viewport:{width,height:width===360?800:width===768?1024:mobile?844:820},
        offline,reducedMotion:"reduce"});
      page.setDefaultTimeout(4500);
      const errors=[];
      page.on("pageerror",e=>errors.push(e.message));
      page.on("console",e=>{if(e.type()==="error") errors.push(e.text());});
      page.on("request",r=>{if(!r.url().startsWith("file:") && !r.url().startsWith(host)) errors.push("Unexpected network");});
      const button=name=>page.getByRole("button",{name,exact:true});
      const label=name=>page.getByLabel(name,{exact:true});
      const list=page.locator(".quality .data-list [data-id]");
      const screenshot=async name=>{
        await page.screenshot({path:resolve(out,name+"-"+width+".png")});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        assert.ok(await page.locator(".quality .data-detail:visible,.quality .data-side:visible,.quality .data-list:visible")
          .evaluateAll(els=>els.every(n=>n.scrollWidth<=n.clientWidth+1)));
        if(mobile) assert.deepEqual(await page.locator(".quality button:visible,.quality select:visible,.quality input:visible")
          .evaluateAll(els=>els.filter(n=>n.offsetWidth<44 || n.offsetHeight<44).map(n=>n.outerHTML.slice(0,80))),[]);
      };
      try {
        const url=offline?pathToFileURL(resolve(viewer,"system.html")).href:host;
        await page.goto(url+"#tab=quality");
        await list.first().waitFor();
        assert.equal(await page.locator(".quality .data-counter strong").innerText(),risks.length+" из "+risks.length);
        await label("Проект рисков").selectOption("orders");
        await screenshot("quality-list");
        await label("Важность").selectOption("high");
        assert.equal(await list.count(),1);
        await list.first().click();
        await page.locator('.risk-target[data-target="orders::controller:OrdersController"]').waitFor();
        await screenshot("quality");
        await button("В избранное").click();
        await button("Убрать из избранного").waitFor();
        await page.locator(".risk-source").click();
        await page.locator(".lib-code .highlight").filter({hasText:"prisma.order.create"}).waitFor();
        await page.goBack();
        await button("Что затронет").click();
        await button("Скачать Markdown").waitFor();
        await page.goBack();
        await page.reload();
        await page.locator(".risk-source").waitFor();
        if(mobile) {
          await button("К списку").click();
          assert.ok(await list.first().evaluate(n=>n===document.activeElement));
        }
        assert.equal(await label("Важность").inputValue(),"high");
        await label("Правило").selectOption("route-without-service");
        await page.getByText("Ничего не найдено.",{exact:true}).first().waitFor();
        await button("Сбросить фильтры").click();
        await label("Поиск по рискам").fill("POST /orders/draft");
        assert.equal(await list.count(),1);
        await list.first().click();
        await page.locator(".risk-target").click();
        await button("Риски объекта · 1").click();
        assert.equal(await list.count(),1);
        assert.match(await list.first().innerText(),/POST/);
        assert.doesNotMatch(await list.first().innerText(),/DELETE/);
        await button("Другие в файле · 3").click();
        assert.equal(await list.count(),3);
        await list.filter({hasText:"DELETE"}).click();
        await page.locator('.risk-target[data-target="orders::route:DELETE:/orders/:id"]').waitFor();
        await page.locator(".quality .data-warning").filter({hasText:"POST"}).waitFor();
        await screenshot("quality-nearby");
        await page.locator(".risk-source").click();
        await page.locator(".lib-code .highlight").filter({hasText:"@Delete"}).waitFor();
        assert.deepEqual(errors,[]);
        console.log("R09 quality, scoped evidence, impact and history",width);
      } catch(e) {
        await page.screenshot({path:resolve(out,"quality-error.png")});
        console.log(errors);
        throw e;
      } finally {await page.close();}
    }
  } finally {server.close();}
}

if(import.meta.url===pathToFileURL(process.argv[1]).href) {
  const browser=await chromium.launch({ executablePath:process.env.ATLAS_CHROMIUM_PATH });
  try {await checkQuality(browser,resolve("outputs/browser"));} finally {await browser.close();}
}
