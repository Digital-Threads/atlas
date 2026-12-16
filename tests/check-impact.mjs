import assert from "node:assert/strict";
import {mkdir,readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {chromium} from "playwright";
import {impactSystem} from "./fixtures/impact-system.mjs";
import {buildCatalog,indexCatalog,getImpact,impactMarkdown,scanWorkspace} from "../dist/index.js";

export async function checkImpact(browser,out) {
  await mkdir(out,{recursive:true});
  const {workspace}=await impactSystem();
  const {graph,outputPath}=await scanWorkspace({workspace});
  const base=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
  const index=indexCatalog(buildCatalog(graph));
  const field=graph.nodes.find(n=>n.type==="rpc_field" && n.label==="Page.title").id;
  const rpc=graph.workspace.links.find(l=>l.protocol==="grpc");
  const topic=graph.workspace.links.find(l=>l.protocol==="kafka").channel.id;
  for(const width of [390,1280,360,768]){
    const page=await browser.newPage({locale:"ru-RU",offline:true,reducedMotion:"reduce",viewport:{width,height:width<500 ? 844:900}});
    const errors=[];
    page.setDefaultTimeout(5000);
    page.on("pageerror",e=>errors.push(e.message));
    page.on("console",e=>{if(e.type()==="error") errors.push(e.text());});
    page.on("request",r=>{if(!r.url().startsWith("file:"))errors.push("remote request");});
    const panel=page.locator(".lib-detail");
    const button=name=>panel.getByRole("button",{name,exact:true});
    const choose=(name,value)=>panel.getByRole("combobox",{name}).selectOption(value);
    const snap=async label=>{
      assert.ok(await panel.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await page.screenshot({path:resolve(out,label+"-"+width+".png")});
    };
    try {
      await page.goto(base+"#"+new URLSearchParams({tab:"flows",type:"rpc_contract",id:rpc.contract.id}));
      await panel.locator(".ia-fields button").filter({hasText:"Page.title"}).click();
      await panel.locator("[data-kind=field]").waitFor();
      await snap("impact-field");
      assert.equal(await panel.locator(".ia-proof").count(),8);
      await choose("Проект потребителя","gateway");
      await panel.getByRole("button",{name:/Читают поле/}).click();
      await page.reload();
      await panel.locator("[data-kind=field]").waitFor();
      const selected=getImpact(index,field,{project:"gateway"});
      const displayed=await panel.locator(".ia-proof").evaluateAll(els=>els.map(e=>e.dataset.source).sort());
      assert.deepEqual(displayed,selected.paths.filter(p=>p.kind==="field").map(p=>p.source.id).sort());
      const [download]=await Promise.all([page.waitForEvent("download"),button("Скачать Markdown").click()]);
      assert.equal(await readFile(await download.path(),"utf8"),impactMarkdown(selected,"field"));
      await panel.locator(".ia-reason button:visible").first().click();
      await panel.locator(".lib-code .highlight").filter({hasText:"return page.title;"}).waitFor();
      await page.goBack();
      await panel.getByRole("button",{name:/Проверки ·/}).click();
      await panel.getByText(/Вызов · CardsController.summary/).waitFor();
      await panel.locator(".ia-tabs").evaluate(el=>el.scrollIntoView({block:"start"}));
      await snap("impact-tests");
      await panel.getByText(/Вызов · CardsController.summary/).click();
      await panel.locator("h2").filter({hasText:"CardsController.summary"}).waitFor();
      await page.goBack();
      await button("Пути").click();
      await choose("Глубина поиска","1");
      await panel.getByText(/Достигнута заданная глубина/).waitFor();
      await button("Расширить поиск").click();
      await choose("Проект потребителя","archive");
      await panel.getByText(/В пределах поиска пути не найдены/).waitFor();
      assert.equal(await panel.locator(".ia-proof").count(),0);
      await page.goto("about:blank");
      await page.goto(base+"#"+new URLSearchParams({tab:"flows",id:topic,impact:"1",consumer:"events"}));
      await panel.getByText("Группа mail · Реплик 2 · dev").waitFor();
      assert.equal(await panel.locator(".ia-proof").count(),2);
      await snap("impact-topic");
      assert.deepEqual(errors,[]);
      console.log("R22/R36 · field, tests, selected Markdown, depth, project and two groups",width);
    } catch(e) {
      await page.screenshot({path:resolve(out,"impact-error.png")});
      throw e;
    } finally {await page.close();}
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});
  try {await checkImpact(browser,resolve("outputs/browser"));}
  finally {await browser.close();}
}
