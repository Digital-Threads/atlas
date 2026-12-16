import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {scanWorkspace} from "../dist/index.js";
import {tracedProject} from "./fixtures/traced-project.mjs";
import {linkSetup} from "./fixtures/link-setup.mjs";
import {serviceHttp} from "./fixtures/service-http.mjs";
import {accessibility} from "./accessibility.mjs";

export async function checkCallEvidence(browser) {
  const {workspace}=await serviceHttp();
  const {outputPath}=await scanWorkspace({workspace});
  const trace=await tracedProject();
  const proposed=await (await linkSetup()).run();
  const home=path=>pathToFileURL(resolve(path,"viewer/index.html")).href;
  for (const [width,locale] of [[1366,"ru-RU"],[390,"en-US"],[320,"ru-RU"],[1280,"en-US"]]) {
    const ru=locale==="ru-RU";
    const page=await browser.newPage({locale,offline:true,viewport:{width,height:820},reducedMotion:"reduce"});
    page.setDefaultTimeout(6500);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if (!r.url().startsWith("file:")) errors.push("network");});
    const fits=async()=>{
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      assert.deepEqual(await page.locator(".call-summary:visible, .recorded-requests:visible, .link-setup:visible, .lib-facts:visible, .compare-route:visible, .execution-facts:visible, .topo-context:visible, aside:visible")
        .evaluateAll(els=>els.filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className)),[]);
    };
    try {
      await page.goto(home(proposed.outputPath));
      await page.locator(".link-setup>button").click();
      const suggestions=page.locator(".link-setup ol");
      await suggestions.waitFor();
      assert.equal(await suggestions.locator("li").count(),2);
      assert.match(await suggestions.innerText(),/ORDER_URL/);
      assert.doesNotMatch(await suggestions.innerText(),/hidden.host.local/);
      if (width===390) await accessibility(page,"Review bindings");
      await suggestions.getByRole("button").filter({hasText:"Sender.wrong"}).click();
      await page.locator(".http-trace").waitFor();
      await page.goBack();
      await suggestions.waitFor();
      await page.goto(home(outputPath));
      const summary=page.locator(".call-summary");
      await summary.waitFor();
      await fits();
      if (width===390) await accessibility(page,"Call summary");
      await summary.getByRole("button",{name:ru?/Пути не совпадают/:/Path mismatch/}).click();
      const compare=page.locator(".compare-route");
      await compare.waitFor();
      const target=page.url();
      assert.match(await compare.innerText(),/POST \/v1\/import\/ready/);
      assert.match(await page.locator(".topo-mismatch").innerText(),/\/extra/);
      assert.match(await page.locator(".lib-facts").innerText(),/POST \/v1\/import\/ready\/extra/);
      await fits();
      if (width===1366) await accessibility(page,"Compare receiver");
      for(const [selector,source] of [[".compare-route button",'@Post("ready")'],[".http-trace button","fetch(root"]]) {
        await page.locator(selector).click();
        await page.locator(".context-card .lib-code .highlight").filter({hasText:source}).waitFor();
        await page.getByRole("button",{name:ru?"К связи":"Back to connection",exact:true}).click();
        await compare.waitFor();
        assert.equal(page.url(),target);
      }
      await page.goBack();
      await summary.waitFor();
      await summary.getByRole("button",{name:ru?/Внешний сервис/:/External service/}).click();
      await page.locator(".address-source").filter({hasText:ru?"Полный путь":"full path"}).waitFor();
      await page.goto(home(trace.outputPath));
      const observed=page.locator(".recorded-requests");
      await observed.waitFor();
      assert.match(await observed.innerText(),/× 2/);
      await observed.getByRole("button",{name:/POST \/checkout/}).click();
      const evidence=page.locator(".execution-facts");
      await evidence.locator(":scope > summary").click();
      assert.match(await evidence.locator(":scope > summary").innerText(),/3$/);
      await evidence.locator(".trace-guide summary").click();
      assert.match(await evidence.locator(".trace-guide").innerText(),/route:POST:\/checkout/);
      assert.match(await evidence.locator(".trace-guide").innerText(),/attachNestRuntime/);
      assert.equal(await evidence.locator("button").count(),3);
      assert.doesNotMatch(await evidence.innerText(),/decline/);
      const skipped=page.locator(".steps button").filter({hasText:"decline"});
      assert.equal(await skipped.locator(".step-proof").textContent(),ru?"По коду":"From code");
      await fits();
      if (width===390) await accessibility(page,"Runtime evidence");
      await evidence.getByRole("button",{name:/receipt/}).click();
      await page.locator(".observed-path").filter({hasText:/2$/}).waitFor();
      await fits();
      assert.deepEqual(errors,[]);
      console.log("CL18–20 · summary to both call sites, branch-specific observations",locale,width);
    } finally {await page.close();}
  }
}
