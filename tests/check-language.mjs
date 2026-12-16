import { checkFirstRun } from "./check-first-run.mjs";
import { accessibility } from "./accessibility.mjs";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { scanSource } from "./fixtures/scan-source.mjs";

export async function checkLanguage(browser) {
  await checkFirstRun(browser);
  const {outputPath}=await scanSource({"src/main.ts":`
    import { Module, Injectable, Controller, Get } from "@nestjs/common";
    @Injectable() class OrdersService {
      save() { return "ok"; }
      retry() {}
      notify() {}
    }
    @UseGuards(AccessGuard) @Controller("orders") class OrdersController {
      constructor(private readonly orders:OrdersService) {}
      @Get() @UseGuards(RateGuard) load():string {
        const text = "Данные проекта";
        setTimeout(()=>this.orders.notify(),0);
        try { return this.orders.save(); }
        catch { this.orders.retry(); throw new Error(text); }
      }
    }
    @Controller() class Worker {
      @EventPattern("orders.placed") run() {}
    }
    @Injectable() class Tasks {
      @Cron("0 0 * * *") nightly() {}
    }
    @Controller("other") class OtherController { @Get() other(){} }
    @Module({controllers:[OtherController]}) class OtherModule {}
    @Module({imports:[OtherModule], controllers:[OrdersController,...(process.env.WORKER?[Worker]:[])],
      providers:[OrdersService,Tasks]}) class OrdersModule {}
  `});
  const url=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
  for (const [width,locale] of [[320,"ru-RU"],[1366,"en-US"],[390,"fr-FR"]]) {
    const page=await browser.newPage({locale,offline:true,viewport:{width,height:820},reducedMotion:"reduce"});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    const button=name=>page.getByRole("button",{name,exact:true});
    const fits=async()=>{
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      assert.deepEqual(await page.locator(".lib-top:visible, .lib-detail:visible, header:visible, aside:visible")
        .evaluateAll(els=>els.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className||e.tagName)),[]);
    };
    try {
      await page.goto(url);
      await page.locator(".dashboard").waitFor();
      const ru=locale.startsWith("ru");
      assert.equal(await page.locator("html").getAttribute("lang"),ru?"ru":"en");
      await fits();
      if(ru) await button("Switch to English").click();
      await page.locator("html[lang=en] .dashboard").waitFor();
      const entries=page.locator(".module-entries");
      await page.locator(".dashboard-modules").click();
      const modules=page.locator(".module-list");
      await modules.waitFor();
      if(width===320) await accessibility(page,"Modules");
      assert.equal(await modules.locator("[data-id]").count(),2);
      const filter=modules.getByRole("searchbox",{name:"Search modules"});
      await filter.fill("GET /orders");
      await modules.locator(".module-match").filter({hasText:"GET /orders"}).waitFor();
      await filter.press("Enter");
      await entries.waitFor();
      await fits();
      if(width===320) await accessibility(page,"Module entry points");
      await button("Members").click();
      await entries.getByText("OrdersService",{exact:false}).first().waitFor();
      await entries.locator(".module-members button").first().click();
      await button("Back to module").click();
      await entries.locator(".module-members").first().waitFor();
      await button("Dependencies").click();
      assert.match(await entries.innerText(),/OtherModule/);
      await entries.locator(".module-tabs button").last().click();
      assert.match(await entries.innerText(),/Conditional|conditionally/i);
      await fits();
      await button("Entry points").click();
      await entries.getByRole("searchbox").fill("orderscontroller");
      assert.equal(await entries.locator(".lib-row").count(),1);
      await entries.locator(".lib-row").click();
      const summary=page.locator(".request-summary");
      await summary.waitFor();
      assert.match(await summary.innerText(),/AccessGuard/);
      assert.match(await summary.innerText(),/RateGuard/);
      await summary.locator(".handler-exits .btn").first().click();
      await page.locator(".lib-code .highlight").filter({hasText:"return this.orders.save()"}).waitFor();
      await button("Back to request").click();
      await button("Back to module").click();
      await entries.waitFor();
      assert.equal(await entries.getByRole("searchbox").inputValue(),"orderscontroller");
      await button("Back to modules").click();
      assert.equal(await filter.inputValue(),"GET /orders");
      await page.goto(url+"#tab=code&type=module");
      await page.reload();
      await modules.waitFor();
      assert.equal(await modules.locator("[data-id]").count(),2);
      await page.goto(url+"#tab=home");
      await page.locator(".dashboard").waitFor();
      const search=page.getByRole("searchbox",{name:"Search system"});
      await search.fill("Orders");
      await search.press("Enter");
      await entries.waitFor();
      await button("Back to search results").waitFor();
      assert.match(page.url(),/tab=modules/);
      await fits();
      assert.equal(await entries.locator("#entries-http .lib-row").count(),1);
      assert.equal(await entries.locator("#entries-jobs .lib-row").count(),1);
      assert.equal(await entries.locator("#entries-events .entry-condition").count(),1);
      assert.doesNotMatch(await entries.innerText(),/other|[а-я]/i);
      await entries.locator("#entries-http .lib-row").click();
      await summary.waitFor();
      await fits();
      assert.match(await summary.innerText(),/Result type · string/);
      assert.match(await summary.innerText(),/Branches outside the main path · 2/);
      assert.equal(await page.locator(".steps button").count(),3);
      await summary.getByText("Branches outside the main path · 2").click();
      await summary.getByText("OrdersService.retry").click();
      await button("Back to main path").waitFor();
      assert.match(await page.locator(".steps").innerText(),/OrdersService.retry/);
      assert.doesNotMatch(await page.locator(".steps").innerText(),/OrdersService.save/);
      await page.reload();
      await button("Back to main path").click();
      await summary.getByText("Branches outside the main path · 2").click();
      await summary.locator(".summary-branch").filter({hasText:"OrdersService.retry"}).locator(".btn-link").click();
      await page.locator(".lib-detail").waitFor();
      assert.match(await page.locator(".lib-detail").innerText(),/Данные проекта/);
      await button("Back to request").click();
      await summary.waitFor();
      const hash=new URL(page.url()).hash;
      await button("Переключить на русский").click();
      await page.locator("html[lang=ru] .request-summary").waitFor();
      assert.equal(new URL(page.url()).hash,hash);
      await page.reload();
      await button("К модулю").click();
      await entries.waitFor();
      assert.match(await entries.innerText(),/Подключается по условию/);
      await page.goto(url+"?lang=en");
      await page.locator("html[lang=en] .dashboard").waitFor();
      await button("Переключить на русский").click();
      await page.locator("html[lang=ru] .dashboard").waitFor();
      assert.deepEqual(errors,[]);
    } finally {await page.close();}
  }
  console.log("English and Russian module drill-down, branches and return navigation OK");
}
