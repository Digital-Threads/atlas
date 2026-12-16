import {transactionProject} from "./fixtures/transaction-project.mjs";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
import assert from "node:assert/strict";
import {accessibility} from "./accessibility.mjs";

export async function checkEvidence(browser) {
  const {outputPath}=await transactionProject();
  const base=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
  for(const [width,locale] of [[1366,"ru-RU"],[390,"en-US"],[320,"ru-RU"]]) {
    const page=await browser.newPage({locale,offline:true,viewport:{width,height:820},reducedMotion:"reduce"});
    const ru=locale==="ru-RU";
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(6000);
    const fits=async()=>{
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      assert.deepEqual(await page.locator(".module-entries:visible,aside:visible,.request-summary:visible,.transaction-evidence:visible")
        .evaluateAll(els=>els.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className)),[]);
    };
    try {
      await page.goto(base);
      await page.locator(".dashboard-modules").click();
      await page.locator('.lib-results button').filter({hasText:"AssetsModule"}).click();
      const entries=page.locator(".module-entries");
      const steps=page.locator(".steps");
      await entries.locator("#entries-rpc .lib-row").click();
      await steps.waitFor();
      assert.match(await steps.innerText(),/Assets.Add/);
      assert.match(await steps.innerText(),/Product/);
      assert.match(await page.locator(".handler-exits").innerText(),/Error/);
      await page.goBack();
      await entries.locator("#entries-http .lib-row").filter({hasText:"/assets/new"}).click();
      await page.locator(".summary-writes .summary-step").first().click();
      const tx=page.locator(".transaction-evidence");
      await tx.waitFor();
      assert.match(await tx.innerText(),/commit · L17/);
      assert.match(await tx.innerText(),/rollback · catch · L20/);
      assert.match(await tx.innerText(),ru?/Выход до вызова/:/Exit before this call/);
      await page.locator(".other-paths button").first().click();
      const before=page.url();
      const path=page.locator(".other-paths .summary-step");
      await path.waitFor();
      assert.equal(await path.count(),1);
      await fits();
      if(width===390) await accessibility(page,"Transaction and alternative paths");
      await path.click();
      await page.waitForURL(url=>url.href!==before);
      await page.reload();
      await tx.waitFor();
      await fits();
      await tx.locator("button").filter({hasText:"rollback"}).click();
      await page.locator(".lib-code .highlight").filter({hasText:"handle.rollback"}).waitFor();
      await page.goBack();
      await tx.waitFor();
      assert.deepEqual(errors,[]);
      console.log("RPC, transaction, path comparison and rollback source",width,locale);
    } finally {await page.close();}
  }
}
