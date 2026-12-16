import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { scanWorkspace, serveViewer } from "../dist/index.js";
import { impactSystem } from "./fixtures/impact-system.mjs";
import { accessibility } from "./accessibility.mjs";
import { frame } from "./lab/exercise.mjs";

export async function checkDensity(browser,out) {
  await mkdir(out,{recursive:true});
  const {graph,outputPath}=await scanWorkspace(await impactSystem());
  const viewer=resolve(outputPath,"viewer");
  const file=pathToFileURL(viewer+"/").href;
  const service=await serveViewer(viewer,0);
  const base="http://127.0.0.1:"+service.address().port+"/";
  const items=new Map(graph.nodes.map(n=>[n.id,n]));
  const count=(id,direction)=>graph.edges.filter(e=>direction==="incoming"?e.to===id:direction==="outgoing"?e.from===id:e.to===id||e.from===id).length;
  try{
    for(const width of [1280,390,360,768,1024,320,760,1000,1160]){
      const page=await browser.newPage({locale:"ru-RU",viewport:{width,height:width>=1024?720:844},offline:true,reducedMotion:"reduce"});
      page.setDefaultTimeout(5000);
      const errors=[];
      page.on("pageerror",e=>errors.push(e.message));
      page.on("request",r=>{if(!r.url().startsWith("file:"))errors.push("network");});
      const button=name=>page.getByRole("button",{name,exact:true});
      const filter=(name,value)=>page.getByRole("combobox",{name,exact:true}).selectOption(value);
      const cells=page.locator(".density-cell");
      const selected=page.locator(".density-cell[aria-pressed=true]");
      const panel=page.locator(".density-inspector");
      const snapshot=async label=>{
        await page.mouse.move(0,0);
        await page.evaluate(frame);
        await page.screenshot({path:resolve(out,label+"-"+width+".png")});
      };
      const verify=async (direction="total")=>{
        await page.evaluate(frame);
        const id=await selected.getAttribute("data-id");
        assert.equal(await panel.getAttribute("data-id"),id);
        assert.equal(await panel.locator("h3").innerText(),items.get(id).label);
        assert.equal(await selected.innerText(),String(count(id,direction)));
        assert.equal(await page.locator(".density").evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
        const parts=await panel.locator(".density-kinds b").allTextContents();
        assert.equal(parts.reduce((sum,value)=>sum+Number(value.replace(/\s/g,"")),0),count(id,direction));
        return id;
      };
      try{
        await page.goto(file+"system.html");
        await button("Связи объектов").click();
        await cells.first().waitFor();
        await snapshot("density");
        if(width===390 || width===1280)await accessibility(page,"Связи объектов "+width);
        const capacity=width>=1160?250:width>=760?72:24;
        assert.equal(await cells.count(),capacity);
        const min=width<1160?44:24;
        assert.ok(await cells.evaluateAll((nodes,min)=>nodes.every(node=>{
          const r=node.getBoundingClientRect();
          return r.width>=min && r.height>=min;
        }),min),"cell target "+width);
        const actual=await cells.evaluateAll(nodes=>nodes.map(n=>[n.dataset.id,Number(n.innerText)]));
        assert.equal(new Set(actual.map(([id])=>id)).size,capacity);
        for(const [id,n] of actual)assert.equal(n,count(id));
        const first=await verify();
        await button("Список").click();
        assert.equal(await selected.getAttribute("data-id"),first);
        assert.equal(await selected.locator("strong").evaluate(el=>el.firstChild.textContent),items.get(first).label);
        await button("Сетка").click();
        assert.equal(await verify(),first);
        const query=page.getByRole("searchbox",{name:"Поиск по объектам"});
        await query.fill("nonexistent-atlas-object");
        await button("Очистить поиск").click();
        await query.fill(actual.at(-1)[0]);
        await query.press("Enter");
        assert.equal(await verify(),actual.at(-1)[0]);
        assert.ok(await selected.evaluate(el=>document.activeElement===el));
        await query.fill("");
        if(width===1280){
          await cells.last().click();
          const before=await verify();
          for(const size of [{width:390,height:550},{width:1024,height:690},{width:1280,height:720}]){
            await page.setViewportSize(size);
            await page.waitForFunction(id=>{
              const cell=document.querySelector('.density-cell[aria-pressed="true"]');
              if(!cell||cell.dataset.id!==id)return false;
              const r=cell.getBoundingClientRect();
              return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===cell;
            },before);
            assert.equal(await verify(),before);
          }
        }
        await cells.first().click();
        await cells.first().focus();
        await page.keyboard.press("ArrowRight");
        await page.waitForFunction(()=>document.activeElement===document.querySelectorAll(".density-cell")[1]);
        assert.equal(await verify(),actual[1][0]);
        await page.keyboard.press("Control+End");
        await page.waitForFunction(()=>document.activeElement===Array.from(document.querySelectorAll(".density-cell")).at(-1));
        assert.equal(await button("Следующая страница").isDisabled(),true);
        await button("Предыдущая страница").click();
        await verify();
        await filter("Порядок объектов","name");
        await filter("Проект","gateway");
        await filter("Тип объекта","method");
        await filter("Направление связи","incoming");
        await verify("incoming");
        assert.ok(await cells.evaluateAll(cells=>cells.length>0 && cells.every(c=>c.dataset.id.startsWith("gateway::method:"))));
        await filter("Направление связи","outgoing");
        await cells.last().click();
        const picked=await verify("outgoing");
        await page.reload();
        await selected.waitFor();
        assert.equal(await verify("outgoing"),picked);
        await button("На карте").click();
        await page.locator(".topo-chart .atlas-core").waitFor();
        await page.goBack();
        await selected.waitFor();
        assert.equal(await verify("outgoing"),picked);
        await button("Карточка").click();
        assert.equal(await page.locator(".lib-id").innerText(),picked);
        await page.goBack();
        await button("Что затронет").click();
        await page.locator(".lib-detail .ia").waitFor();
        await page.goBack();
        await selected.waitFor();
        assert.equal(await verify("outgoing"),picked);
        await button("К обзору").click();
        await page.locator(".lib-wire").waitFor();
        assert.deepEqual(errors,[]);
        console.log("Density · count, scope, keyboard, map, card, Impact, Back",width);
      } catch(e){
        await snapshot("density-failure");
        throw e;
      } finally{await page.close();}
    }
    await slowCatalog(browser,base,out);
    await edgeCases(browser,base);
  }finally{service.close();}
}

async function edgeCases(browser,base){
  const page=await browser.newPage({locale:"ru-RU",});
  page.setDefaultTimeout(5000);
  try{
    await page.route("**/catalog-data.js",async route=>{
      const response=await route.fetch();
      const body=await response.text()+`
        const snapshot=window.__ATLAS_CATALOG__;
        const [a,b]=snapshot.nodes;
        snapshot.edges=[[a,a],[a,b],[a,b],[b,a]].map(([from,to],i)=>({
          id:"edge-"+i, type:"depends_on", from:from.id, to:to.id
        }));`;
      await route.fulfill({response,body});
    });
    await page.goto(base+"system.html#tab=home&mode=density&pick=missing");
    await page.getByRole("button",{name:"Показать все объекты"}).click();
    await page.locator(".density-cell").first().waitFor();
    assert.deepEqual(await page.locator(".density-stats b").allTextContents(),["4","2","3"]);
    assert.equal(await page.locator(".density-cell[data-neighbor]").count(),1);
    await page.locator(".density-cell[data-neighbor]").click();
    assert.deepEqual(await page.locator(".density-stats b").allTextContents(),["3","2","1"]);
    console.log("Density · stale selection, loop and parallel edges");
  }finally{await page.close();}
}

async function slowCatalog(browser,base,out){
  const page=await browser.newPage({locale:"ru-RU",viewport:{width:390,height:844}});
  page.setDefaultTimeout(6500);
  const query=page.getByRole("searchbox",{name:"Поиск по системе"});
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(!r.url().startsWith(base))errors.push("remote");});
  try{
    const target="gateway::method:CardsController.summary";
    const start=async()=>{
      const hold=Promise.withResolvers();
      await page.route("**/catalog-data.js",route=>hold.resolve(route),{times:1});
      await page.goto(base+"system.html",{waitUntil:"commit"});
      await page.getByText("Загрузка каталога…").waitFor();
      await query.focus();
      return hold.promise;
    };
    const first=await start();
    await page.getByRole("button",{name:"Оформление карты"}).click();
    await page.getByRole("button",{name:"Лагуна",exact:true}).click();
    await page.getByRole("button",{name:"Применить",exact:true}).click();
    await page.locator("dialog.appearance").waitFor({state:"detached"});
    assert.equal(await page.locator("html").getAttribute("data-palette"),"teal");
    await page.setViewportSize({width:390,height:460});
    await query.pressSequentially("CardsContr");
    await query.press("Enter");
    await query.fill("GET /pages");
    await page.screenshot({path:resolve(out,"density-loading-390.png")});
    await first.continue();
    await page.locator(".lib-results [data-id]").first().waitFor();
    assert.equal(await page.locator(".lib-detail").count(),0);
    assert.equal(await query.inputValue(),"GET /pages");
    assert.ok(await query.evaluate(el=>document.activeElement===el));
    const second=await start();
    await query.fill(target);
    await query.press("Enter");
    await second.continue();
    assert.equal(await page.locator(".lib-id").innerText(),target);
    const third=await start();
    await query.fill(target);
    await third.abort();
    await page.getByRole("alert").waitFor();
    await page.getByRole("button",{name:"Загрузить снова"}).click();
    await page.locator('.lib-results [data-id="'+target+'"]').waitFor();
    assert.equal(await query.inputValue(),target);
    assert.deepEqual(errors,[]);
    console.log("Early search · held input, corrected Enter, retry");
  }finally{await page.close();}
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});
  try{await checkDensity(browser,resolve("outputs/browser"));}
  finally{await browser.close();}
}
