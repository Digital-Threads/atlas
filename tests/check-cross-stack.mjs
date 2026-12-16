import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { cross, discover, installFactoryFixture } from "./fixtures/cross-stack.mjs";
import { buildRequestIndex } from "../dist/index.js";

export async function checkCrossStack(browser) {
  const root=await cross();
  for(const external of [false,true]){
    if(external)await installFactoryFixture(root);
    const {graph,outputPath}=await discover(root);
    const route=buildRequestIndex(graph).routes[0];
    const url=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
    for(const [width,lang] of [[1366,"ru"],[390,"en"]]){
      const page=await browser.newPage({offline:true,viewport:{width,height:820},reducedMotion:"reduce"});
      const errors=[];
      page.on("pageerror",e=>errors.push(e.message));
      page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url())});
      page.setDefaultTimeout(7500);
      try {
        await page.goto(url+"?lang="+lang+"#"+new URLSearchParams({route:route.id,step:0}));
        const calls=page.locator("aside .request-departures");
        await calls.locator("summary").click();
        await calls.locator(".summary-step").first().click();
        const steps=page.locator(".steps button");
        if(external) {
          const review=page.locator("aside .rpc-review");
          await review.waitFor({state:"attached"});
          assert.match(await review.innerText(),/1\.0\.0.*0\.8\.0/s);
          assert.equal(await steps.count(),3);
          await review.locator("button").click();
          await page.locator("aside h2").filter({hasText:"BooksService.list"}).waitFor();
          assert.match(await steps.last().innerText(),/Books\.all/);
          await page.locator(".context-trail button").first().click();
          await review.waitFor({state:"attached"});
        }else{
          const proof=page.locator("aside .auto-grpc");
          await proof.waitFor({state:"attached"});
          assert.match(await proof.innerText(),/BOOKS_SERVICE_NAME/);
          assert.match(await proof.innerText(),/apps\/library\/src\/main.ts/);
          assert.equal(await steps.last().getAttribute("aria-current"),"step");
          await page.reload();
          await proof.waitFor({state:"attached"});
          assert.equal(await steps.last().getAttribute("aria-current"),"step");
        }
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        assert.deepEqual(errors,[]);
      } finally {await page.close();}
    }
  }
  console.log("Automatic gRPC evidence, separate factory and return to the call site passed");
}
