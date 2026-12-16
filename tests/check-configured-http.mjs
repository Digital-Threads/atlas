import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { scanWorkspace } from "../dist/index.js";
import { checkCallEvidence } from "./check-call-evidence.mjs";
import { serviceHttp } from "./fixtures/service-http.mjs";
import { configuredHttp } from "./fixtures/configured-http.mjs";

export async function checkConfiguredHttp(browser) {
  await checkCallEvidence(browser);
  await checkCallback(browser);
  const {dir,workspace}=await configuredHttp();
  const explicit=await scanWorkspace({workspace});
  const detected=await scanWorkspace({directory:dir,projects:explicit.graph.workspace.projects.map(({id})=>({id,path:id}))});
  for(const width of [1280,390]) {
    const page=await browser.newPage({locale:"ru-RU",offline:true,viewport:{width,height:820},reducedMotion:"reduce"});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(!r.url().startsWith("file:"))errors.push("network");});
    try {
      for (const result of [explicit,detected]) {
        const {graph,outputPath}=result;
        const link=graph.workspace.links.find(l=>l.client==="config:events.origin");
        assert.equal(link.status,result===explicit?"linked":"unresolved");
        const base=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
        const target=base+"#"+new URLSearchParams({tab:"map",mode:"links",project:link.source,pick:link.id});
        await page.goto(target);
        const addresses=page.locator(".lib-facts .address-source");
        await addresses.getByText("EVENTS_URL",{exact:true}).waitFor();
        assert.equal(await addresses.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
        assert.equal(await addresses.getByText("config:events.origin",{exact:true}).count(),result===explicit?0:1);
        await addresses.getByRole("button").click();
        await page.locator(".lib-code .highlight").filter({hasText:"config.get"}).waitFor();
        await page.goBack();
        await addresses.waitFor();
        assert.equal(page.url(),target);
        await page.locator(".lib-facts button").filter({hasText:"gateway/src/main.ts · L14"}).click();
        await page.locator(".lib-code .highlight").filter({hasText:"fetch("}).waitFor();
        await page.goBack();
        await addresses.waitFor();
        if (result===explicit) {
          await page.locator(".lib-facts button").filter({hasText:"cms/src/main.ts"}).click();
          await page.locator(".lib-code .highlight").filter({hasText:"save()"}).waitFor();
        }
      }
      assert.deepEqual(errors,[]);
      console.log("Configured HTTP client, key, call, receiving handler and history",width);
    } finally {await page.close();}
  }
}

async function checkCallback(browser){
  const {workspace}=await serviceHttp();
  const {graph,outputPath}=await scanWorkspace({workspace});
  const links=graph.workspace.links;
  const root=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
  for(const width of [320,1366]){
    const page=await browser.newPage({locale:"ru-RU",viewport:{width,height:844},offline:true,reducedMotion:"reduce"});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on("request",r=>{if(!r.url().startsWith("file:"))errors.push("network");});
    page.on("pageerror",e=>errors.push(e.message));
    const chain=page.locator(".http-trace");
    const jump=async link=>{
      const url=root+"#"+new URLSearchParams({tab:"map",mode:"links",project:link.source,pick:link.id});
      await page.goto(url);
      await chain.waitFor();
      return url;
    };
    const back=async target=>{
      await page.getByRole("button",{name:"К связи",exact:true}).click();
      await chain.waitFor();
      assert.equal(page.url(),target);
      assert.ok(await chain.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    };
    try{
      const link=links.find(l=>l.transportMethod);
      const target=await jump(link);
      for(const [i,text] of ["this.send(","fetch(url","complete()"].entries()){
        await chain.locator("button").nth(i).click();
        await page.locator(".context-card .lib-code .highlight").filter({hasText:text}).waitFor();
        assert.equal(await page.locator(".lib-results").count(),0);
        if(i===1)await page.reload();
        await back(target);
      }
      await page.getByRole("button",{name:"В центр",exact:true}).click();
      assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("pick"),link.id);
      await page.getByText("Входящая связь",{exact:false}).first().waitFor();
      const chart=page.locator(".topo-chart");
      await chart.getByText("Есть обработчик",{exact:true}).waitFor();
      // Two incoming calls from one project have different outcomes.
      // On a phone the second node is reached by paging the neighbourhood.
      if(width===320) {
        await page.locator(".topo-more").click();
        await page.locator(".address-warning").waitFor();
        await chart.getByText("Сверить путь",{exact:true}).waitFor();
        await page.goBack();
        await chart.getByText("Есть обработчик",{exact:true}).waitFor();
        assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("pick"),link.id);
      } else {
        await chart.getByText("Сверить путь",{exact:true}).waitFor();
      }
      await page.getByRole("button",{name:"Между точками",exact:true}).click();
      await page.locator(".journey").waitFor();
      await page.getByRole("button",{name:"К связи",exact:true}).click();
      await chain.waitFor();
      assert.equal(await chain.getByRole("button").count(),3);
      await jump(links.find(l=>l.addressPath?.suffix));
      await page.locator(".address-warning").waitFor();
      assert.equal(await chain.getByRole("button").count(),1);
      const cms=await jump(links.find(l=>l.collection));
      await chain.getByText("Регистрация коллекции").waitFor();
      await chain.locator("button").last().click();
      await page.locator(".context-card h2").filter({hasText:"Posts.ts"}).waitFor();
      await back(cms);
      assert.deepEqual(errors,[]);
      console.log("MS04 · client, transport, callback, full path, collection and return",width);
    } finally{await page.close();}
  }
}
