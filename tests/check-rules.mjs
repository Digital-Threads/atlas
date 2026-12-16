import assert from "node:assert/strict";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
import {libraryProject} from "./fixtures/library-project.mjs";
import {accessibility} from "./accessibility.mjs";

export async function checkRules(browser){
  const {outputPath}=await libraryProject();
  const url=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
  for(const [width,locale] of [[1366,"ru-RU"],[390,"en-US"]]){
    const page=await browser.newPage({locale,offline:true,viewport:{width,height:840},reducedMotion:"reduce"});
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    page.setDefaultTimeout(5000);
    const ru=locale==="ru-RU";
    const button=name=>page.getByRole("button",{name});
    const search=page.locator(".lib-top input");
    const paste=(selector,text)=>selector.evaluate((element,value)=>{
      const data=new DataTransfer();
      data.setData("text/plain",value);
      element.dispatchEvent(new ClipboardEvent("paste",{bubbles:true,cancelable:true,clipboardData:data}));
    },text);
    try {
      await page.goto(url);
      await search.fill("oldCatalogue");
      await button(ru?"Искать в коде":"Search in code").click();
      const hits=page.locator(".code-results .lib-row");
      await hits.filter({hasText:"archive"}).waitFor();
      await search.fill("LoanState.PENDING");
      await hits.nth(1).waitFor();
      assert.equal(await hits.count(),2);
      await accessibility(page,"Search across code");
      await hits.nth(1).click();
      await page.locator(".lib-code .highlight").filter({hasText:"days<=14"}).waitFor();
      await page.goBack();
      await button(ru?"Вернуться к объектам":"Back to objects").click();
      await search.fill("LendingModule");
      const lending=page.locator(".lib-results [data-id]").filter({hasText:"LendingModule"}).first();
      await lending.click();
      await page.locator(".module-entries .lib-row").filter({hasText:"POST /loans"}).first().click();
      await page.locator(".request-helpers summary").click();
      await page.locator(".request-helpers button").filter({hasText:"withinLimit"}).waitFor();
      await page.locator(".jump-step").click();
      await page.locator(".step-picker input").fill("LoanState.PENDING");
      const lines=page.locator(".step-picker .results button").filter({hasText:"withinLimit"});
      await lines.nth(1).click();
      await page.locator(".lib-code .highlight").filter({hasText:"days<=14"}).waitFor();
      await page.goBack();
      await page.locator(".step-link summary").click();
      await page.locator(".portable-toggle").click();
      const fragment=await page.locator(".step-link input").inputValue();
      assert.match(fragment,/^#route=.*snapshot=/);
      assert.ok(!fragment.includes(outputPath));
      await page.goto(url);
      await paste(search,fragment);
      await page.locator(".request-summary").waitFor();
      assert.ok(page.url().endsWith(fragment));
      await page.keyboard.press("Control+k");
      await page.locator(".route-picker input").fill("LibraryService");
      await page.locator(".search-all").click();
      await page.locator(".lib-results button").filter({hasText:"LibraryService.create"}).first().waitFor();
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      assert.deepEqual(errors,[]);
    } finally {await page.close();}
  }
}
