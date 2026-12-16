import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { scanWorkspace, serveViewer } from "../dist/index.js";
import { addServiceLoad, largeWorkspace } from "./fixtures/large-workspace.mjs";
import { readCatalog } from "./fixtures/offline.mjs";
import { frame } from "./lab/exercise.mjs";

export async function checkPreviews(browser,out) {
  await mkdir(out,{recursive:true});
  const full=process.env.ATLAS_LARGE_WORKSPACE==="full";
  const fixture=await largeWorkspace(full?500:2);
  if(full)await addServiceLoad(fixture.dir,fixture.services);
  const {outputPath}=await scanWorkspace(fixture);
  const {previewFiles:files,revision}=await readCatalog(outputPath);
  const dir=resolve(outputPath,"viewer");
  const server=await serveViewer(dir,0);
  const http="http://127.0.0.1:"+server.address().port+"/";
  const file=pathToFileURL(dir+"/").href;
  try {
    for(const width of full?[360,1280]:[360,1280,390]){
      const offline=full || width===360;
      const base=offline?file:http;
      const page=await browser.newPage({locale:"ru-RU",offline,viewport:{width,height:width<760?800:720}});
      page.setDefaultTimeout(full?12000:5000);
      const requests=[],errors=[];
      page.on("request",r=>{
        if(!r.url().startsWith(base))errors.push(r.url());
        if(r.url().includes("method-data"))requests.push(r.url().slice(base.length));
      });
      page.on("pageerror",e=>errors.push(e.message));
      const url=(id,n=0,line=true)=>new URLSearchParams({tab:"all",
        id:id+"::method:SnapshotService.inspect"+n,...(line?{line:String(4+3*n)}:{})}).toString();
      const visit=async hash=>page.evaluate(hash=>location.hash=hash,hash);
      const source=(id,n=0)=>page.locator(".lib-code .highlight").filter({hasText:"source-"+id+"-"+n});
      const retry=page.getByRole("button",{name:"Загрузить снова"});
      const visible=async el=>{
        await el.waitFor();
        await page.evaluate(frame);
        assert.ok(await el.evaluate(e=>{
          const r=e.getBoundingClientRect();
          return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        }));
        assert.ok(await page.locator(".lib-detail").evaluate(e=>e.scrollWidth<=e.clientWidth+1));
      };
      const capture=name=>page.screenshot({path:resolve(out,"preview-"+name+"-"+width+".png")});
      try{
        await page.goto(base+"system.html");
        if(full){
          const button=name=>page.getByRole("button",{name,exact:true});
          await button("Открыть путь · GET /pages").click();
          await page.locator(".file").filter({hasText:"catalog/src/main.ts"}).waitFor();
          await page.locator(".line.current[data-line='6']").waitFor();
          await button("Место вызова").click();
          await page.locator(".file").filter({hasText:"gateway/src/main.ts"}).waitFor();
          await page.locator(".line.current[data-line='7']").waitFor();
          await page.goBack();
          await page.locator(".lib-facts").getByText("gateway/src/main.ts · L7").waitFor();
          assert.equal(await page.evaluate(()=>window.__ATLAS_FLOW__.snapshot),revision);
          await capture("rpc-return");
        }
        await page.locator(".lib-facts").getByText("gateway/src/main.ts · L7").click();
        await visible(page.locator(".lib-code .highlight").filter({hasText:"rpc.list("}));
        await visit(url("archive",0,false));
        const summary=page.locator(".lib-code summary");
        await page.locator(".lib-code:not([open])").waitFor();
        assert.deepEqual(requests,[]);
        await summary.press("Enter");
        await page.locator(".lib-code pre").filter({hasText:"source-archive-0"}).waitFor();
        await visit(url("archive",1));
        await visible(source("archive",1));
        assert.deepEqual(requests,[files.archive]);
        if(!offline){
          const slow=Promise.withResolvers();
          await page.route(base+files.gateway,r=>slow.resolve(r),{times:1});
          await visit(url("gateway"));
          const loading=page.locator(".lib-code [role=status]");
          await visible(loading);
          await capture("loading");
          await visit(url("gateway",1));
          await visible(loading);
          await page.getByRole("searchbox",{name:"Поиск по системе"}).fill("inspect0");
          await page.getByRole("combobox",{name:"Проект",exact:true}).selectOption("cms");
          await page.locator('.lib-results button[data-id="cms::method:SnapshotService.inspect0"]').waitFor();
          await visit(url("cms"));
          await visible(source("cms"));
          const response=page.waitForEvent("requestfinished",r=>r.url()===base+files.gateway);
          await (await slow.promise).continue();
          await response;
          await visible(source("cms"));
          await visit(url("gateway",1));
          await visible(source("gateway",1));
          assert.deepEqual(requests,[files.archive,files.gateway,files.cms]);
          const path=base+files.events;
          await page.route(path,r=>r.abort(),{times:1});
          await visit(url("events"));
          await visible(retry);
          await capture("error");
          for(const body of [
            (await readFile(resolve(dir,files.events),"utf8")).replace(revision,"old"),
            await readFile(resolve(dir,files.cms),"utf8"),
          ]){
            await page.route(path,r=>r.fulfill({body,contentType:"text/javascript"}),{times:1});
            const done=page.waitForEvent("requestfinished",r=>r.url()===path);
            await retry.press("Enter");
            await done;
            await page.getByRole("alert").filter({hasText:"другого снимка"}).waitFor();
            assert.equal(await page.locator(".lib-code pre").count(),0);
          }
          await retry.press("Enter");
          await visible(source("events"));
          assert.equal(await summary.evaluate(e=>e===document.activeElement),true);
          assert.equal(requests.filter(r=>r===files.events).length,4);
        }
        await visit(url("catalog"));
        await visible(source("catalog"));
        await capture("ready");
        await page.goBack();
        await visible(offline?source("archive",1):source("events"));
        assert.ok(await page.evaluate(()=>!window.__ATLAS_METHODS__&&!document.querySelector('script[src*="method-data"]')));
        if(full){
          const search=page.getByRole("searchbox",{name:"Поиск по системе"});
          await search.fill("Invoices74Service.total99");
          await page.locator('.lib-results button[data-id="gateway::method:Invoices74Service.total99"]').click();
          await summary.click();
          await page.locator(".lib-code pre").filter({hasText:"this.fee(99)"}).waitFor();
          await page.goBack();
          await page.locator('.lib-results button[data-id="gateway::method:Invoices74Service.total99"]').waitFor();
          console.log("Offline workspace · HTTP, RPC, source, Back and search",width);
        }
        assert.deepEqual(errors,[]);
      }finally{await page.close();}
    }
    if(full){
      fixture.manifest.environment="preview";
      fixture.manifest.bindings[0].target="archive/main";
      await writeFile(fixture.workspace,JSON.stringify(fixture.manifest));
      const changed=await scanWorkspace(fixture);
      assert.notEqual(changed.graph.workspace.revision,revision);
      const page=await browser.newPage({locale:"ru-RU",offline:true,viewport:{width:390,height:800}});
      try{
        await page.goto(file+"system.html");
        await page.locator(".lib-wire").waitFor();
        const current=await page.evaluate(()=>window.__ATLAS_FLOW__.workspace);
        assert.equal(current.environment,"preview");
        assert.equal(current.links.find(l=>l.protocol==="grpc").reason,"missing_handler");
        await page.getByRole("searchbox",{name:"Поиск по системе"}).fill("Invoices74Service.total99");
        await page.locator('.lib-results button[data-id="gateway::method:Invoices74Service.total99"]').waitFor();
        assert.ok(!await page.locator(".lib-detail").count());
        console.log("Offline workspace · changed environment and missing handler");
      }finally{await page.close();}
    }
  }finally{server.close();}
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});
  try {await checkPreviews(browser,resolve("outputs/browser"));}
  finally {await browser.close();}
}
