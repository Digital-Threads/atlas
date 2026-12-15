import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { scanWorkspace } from "../dist/index.js";
import { checkBindings } from "./check-bindings.mjs";
import { combined } from "./fixtures/combined.mjs";

export async function checkReturn(browser,out,viewer) {
  await checkBindings(browser,out);
  const {dir,manifest,workspace}=await combined();
  const server=resolve(dir,"archive/src/main.ts");
  await writeFile(server,(await readFile(server,"utf8")).replace('"Archive"','"Catalog"'));
  manifest.environment="preview";
  manifest.bindings[0].target="archive/main";
  await writeFile(workspace,JSON.stringify(manifest));
  const preview=await scanWorkspace({workspace});
  const url=dir=>pathToFileURL(resolve(dir,"index.html")).href;
  for(const width of [390,1280]) {
    const page=await browser.newPage({locale:"ru-RU",offline:true,viewport:{width,height:width===390?844:720},reducedMotion:"reduce"});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("console",e=>{if(e.type()==="error") errors.push(e.text());});
    const button=name=>page.getByRole("button",{name,exact:true});
    const content=page.locator(".lib-content");
    const position=()=>content.evaluate(el=>el.scrollTop);
    try {
      if(width===390) await page.addInitScript(()=>{window.ResizeObserver=undefined;});
      for(const [folder,environment,destination] of [[viewer,"local","catalog"],[resolve(preview.outputPath,"viewer"),"preview","archive"]]) {
        await page.goto(url(folder));
        await page.locator(".lib-meta").filter({hasText:environment}).waitFor();
        const control=button("Открыть путь · GET /pages");
        await control.scrollIntoViewIfNeeded();
        await control.focus();
        const scroll=await position();
        await control.press("Enter");
        await page.locator(".remote b").filter({hasText:"gateway → "+destination}).waitFor();
        await page.locator(".remote .contract-versions").filter({hasText:/Lock-файл\s*1\.0\.0.*Исходники\s*1\.0\.0/}).waitFor();
        await page.locator(".file").filter({hasText:destination+"/src/main.ts"}).waitFor();
        await page.locator(".line.current[data-line='6']").waitFor();
        await button("Место вызова").click();
        await page.reload();
        await page.locator(".line.current[data-line='7']").filter({hasText:"rpc.list"}).waitFor();
        await page.goBack();
        await page.waitForFunction(()=>document.activeElement?.matches(".lib-facts .btn-primary") && document.activeElement.innerText.includes("Открыть путь · GET /pages"));
        assert.equal(await position(),scroll);
        await page.goForward();
        await page.locator(".line.current[data-line='7']").waitFor();
        await button("Реализация").click();
        await page.locator(".file").filter({hasText:destination+"/src/main.ts"}).waitFor();
        assert.ok(!decodeURIComponent(new URL(page.url()).hash).includes("rpc.list("));
      }
      await page.goto(url(viewer)+"#tab=code");
      const more=page.locator(".lib-results button").filter({hasText:/Ещё/}).last();
      await more.click();
      const row=page.locator(".lib-results button[aria-pressed]").nth(72);
      await row.scrollIntoViewIfNeeded();
      await row.focus();
      const pos=await position();
      const name=await row.innerText();
      await row.press("Enter");
      await page.locator(".lib-detail h2").waitFor();
      await page.goBack();
      await page.waitForFunction(()=>document.activeElement?.closest(".lib-results")!==null);
      assert.equal(await row.innerText(),name);
      assert.ok(await row.evaluate(n=>n===document.activeElement));
      assert.equal(await position(),pos);
      // A reloaded detail has no mounted list state. The explicit return
      // must still restore the second page and the exact invoking row.
      const id=await row.getAttribute("data-id");
      await row.press("Enter");
      await button("К списку").waitFor();
      await page.reload();
      await button("К списку").click();
      await page.waitForFunction(id=>document.activeElement?.dataset.id===id,id);
      assert.equal(await position(),pos);
      assert.equal(await row.innerText(),name);
      assert.deepEqual(errors,[]);
      console.log("R35 two environment snapshots, RPC selection, version, Back/Forward and paged results",width);
    } catch(error) {
      await page.screenshot({path:resolve(out,"return-error.png")});
      throw error;
    } finally {await page.close();}
  }
}
