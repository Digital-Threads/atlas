import {checkEvidence} from "./check-evidence.mjs";
import { firstProject } from "./fixtures/first-project.mjs";
import { scanSource } from "./fixtures/scan-source.mjs";
import { accessibility } from "./accessibility.mjs";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { gunzipSync } from "node:zlib";
import { readCatalog } from "./fixtures/offline.mjs";
import { pathToFileURL } from "node:url";

export async function checkFirstRun(browser) {
  await checkEvidence(browser);
  const {outputPath}=await firstProject();
  const worker=await scanSource({"src/jobs.ts":`
    @Injectable() export class Batch { @Cron("0 2 * * *") nightly(){} }
    @Module({providers:[Batch]}) export class JobsModule {}
  `});
  const home=output=>pathToFileURL(resolve(output,"viewer/index.html")).href;
  for(const [width,locale] of [[1366,"ru-RU"],[390,"en-US"],[320,"ru-RU"]]) {
    const page=await browser.newPage({locale,viewport:{width,height:820},offline:true,reducedMotion:"reduce"});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    const ru=locale==="ru-RU";
    const button=(name)=>page.getByRole("button",{name,exact:true});
    const fits=async()=>{
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      assert.deepEqual(await page.locator(".lib-top:visible, .lib-content:visible, .lib-detail:visible, .context-trail:visible, aside:visible")
        .evaluateAll(list=>list.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className)),[]);
    };
    try {
      await page.goto(home(outputPath));
      await page.locator(".first-actions").waitFor();
      if(width===390) await accessibility(page,"First run");
      await page.locator(".search-samples button").first().click();
      const search=page.locator(".lib-top input");
      assert.ok(await search.inputValue());
      await search.fill("https://example.invalid/products/42?test=private#fragment");
      await search.press("Enter");
      assert.equal(await search.inputValue(),"/products/42");
      assert.doesNotMatch(page.url(),/example.invalid|private|fragment/);
      assert.equal(await page.locator(".lib-detail").count(),0);
      await page.locator(".search-groups button").filter({hasText:ru?"Модули":"Modules"}).click();
      await page.locator(".lib-results button").filter({hasText:"CatalogModule"}).click();
      const entries=page.locator(".module-entries");
      await entries.waitFor();
      await entries.getByRole("searchbox").fill("POST /products/42");
      assert.equal(await entries.locator(".lib-row").count(),1);
      await button(ru?"Данные и вызовы":"Data and calls").click();
      await entries.getByRole("searchbox").fill("Product");
      await entries.getByText("Product",{exact:true}).click();
      assert.match(await entries.innerText(),/worker.spec.ts/);
      await fits();
      if(width===390) await accessibility(page,"Module resources");
      await entries.getByText("GET /products/:id",{exact:true}).click();
      const summary=page.locator(".request-summary");
      await summary.waitFor();
      assert.match(page.url(),/effect=1/);
      await page.reload();
      await summary.waitFor();
      assert.equal(await page.locator(".steps button").count(),7);
      assert.match(await summary.innerText(),ru?/откатиться/:/roll back/);
      await summary.locator(".summary-step").filter({hasText:"Product"}).first().click();
      await page.locator(".line.current").filter({hasText:"product.create"}).waitFor();
      await page.locator(".branch-access summary").click();
      assert.equal(await page.locator(".branch-access .access-results button").count(),5);
      await fits();
      await button(ru?"К модулю":"Back to module").click();
      await entries.locator(".module-effects").waitFor();
      assert.equal(await entries.getByRole("searchbox").inputValue(),"Product");
      await entries.getByText("GET /products/:id",{exact:true}).waitFor();
      await button(ru?"Точки входа":"Entry points").click();
      assert.equal(await entries.getByRole("searchbox").inputValue(),"POST /products/42");
      await entries.getByRole("searchbox").fill("");
      await entries.locator("#entries-events .lib-row").click();
      await summary.waitFor();
      assert.match(await page.locator(".steps").innerText(),/Worker.refresh/);
      assert.doesNotMatch(await page.locator(".steps").innerText(),/HTTP/);
      await page.goto(home(worker.outputPath));
      await page.locator(".first-actions").waitFor();
      assert.equal(await page.locator(".find-route").count(),0);
      await page.locator(".first-actions button").filter({hasText:ru?/фоновую/:/background/i}).click();
      await page.locator(".lib-results button").filter({hasText:"Batch.nightly"}).click();
      await button(ru?"Проследить обработку":"Trace handler").click();
      await summary.waitFor();
      assert.match(await summary.innerText(),/0 2 \* \* \*/);
      await fits();
      assert.deepEqual(errors,[]);
      console.log("First run, real URL, module, nested writes, worker-only scan",width);
    } finally {await page.close();}
  }
  await checkLargeCatalog(browser);
}

async function checkLargeCatalog(browser) {
  const prefix="part/".repeat(250);
  const files=Object.fromEntries(Array.from({length:32},(_,i)=>["src/c"+i+".ts",
    'import {Controller, Get} from "@nestjs/common"; @Controller("'+prefix+i+'") export class App'+i+' {'+
      Array.from({length:10},(_,j)=>'@Get("r'+j+'") route'+j+'(){}').join("\n")+'}']));
  const {outputPath}=await scanSource(files);
  const file=resolve(outputPath,"viewer/catalog-fast.js");
  const compact=await readFile(file,"utf8");
  const encoded=JSON.parse(compact.slice(compact.indexOf("=")+1,-2));
  const raw=await readCatalog(outputPath);
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(encoded,"base64")).toString()),raw);
  for (const mode of ["packed","unsupported","damaged"]) {
    const page=await browser.newPage({offline:true});
    page.setDefaultTimeout(7000);
    const loads=[];
    page.on("request",r=>{if(r.url().includes("catalog-")) loads.push(r.url().split("/").pop());});
    try {
      if(mode==="unsupported") await page.addInitScript(()=>{window.DecompressionStream=undefined;});
      if(mode==="damaged") await writeFile(file,'document.currentScript.packed="invalid";');
      await page.goto(pathToFileURL(resolve(outputPath,"viewer/index.html")).href);
      await page.locator(".first-actions").waitFor();
      assert.equal(await page.evaluate(()=>window.__ATLAS_CATALOG__.nodes.length),raw.nodes.length);
      assert.deepEqual(loads,mode==="packed" ? ["catalog-fast.js"] :
        mode==="unsupported" ? ["catalog-data.js"] : ["catalog-fast.js","catalog-data.js"]);
    } finally {await page.close();}
  }
  console.log("Large offline catalog, matching projections and both fallback paths");
}
