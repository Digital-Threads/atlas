import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {accessibility} from "./accessibility.mjs";

export async function checkCatalogList(browser,outputPath,out) {
  const base=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
  for(const width of [320,768,1024,1280]) {
    const touch=width<=1024;
    const page=await browser.newPage({locale:"ru-RU",offline:true,hasTouch:touch,viewport:{width,height:760},reducedMotion:"reduce"});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on("pageerror",err=>errors.push(err.message));
    page.on("request",r=>{if(!r.url().startsWith("file:")) errors.push(r.url());});
    const search=page.locator(".catalog-filter input");
    const rows=page.locator(".lib-results [data-id]");
    const ids=()=>rows.evaluateAll(els=>els.map(e=>e.dataset.id));
    const button=name=>page.getByRole("button",{name,exact:typeof name==="string"});
    const focus=id=>page.waitForFunction(id=>document.activeElement?.dataset.id===id,id);
    const tab=async (id,name)=>{
      const menu=page.getByLabel("Раздел",{exact:true});
      if(await menu.isVisible()) await menu.selectOption(id);
      else await button(name).click();
      await search.waitFor();
    };
    const screen=async label=>{
      assert.ok(await page.locator(".catalog-list").evaluate(e=>e.scrollWidth<=e.clientWidth+1),label);
      if(touch) {
        const small=await page.locator(".catalog-list :is(button:enabled,select,input):visible").evaluateAll(els=>
          els.flatMap(el=>{
            const {width,height}=el.getBoundingClientRect();
            return width<44 || height<44 ? [[el.getAttribute("aria-label") ?? el.textContent,width,height]] : [];
          }));
        assert.deepEqual(small,[],label+" · "+width+" px");
      }
      if(width===320) await accessibility(page,label);
    };
    try {
      await page.goto(base+"#tab=code");
      await search.fill("PageController.list");
      await page.getByLabel("Тип объекта",{exact:true}).selectOption("method");
      const methods=await ids();
      assert.equal(methods.length,3);
      assert.equal(await button(/^Методы/).locator("span").textContent(),"3");
      await screen("Component list");
      await search.press("ArrowDown");
      await focus(methods[0]);
      await page.keyboard.press("ArrowUp");
      assert.ok(await search.evaluate(e=>document.activeElement===e));
      await search.press("Enter");
      await page.keyboard.press("Enter");
      await button("В избранное").click();
      await button("К списку").click();
      await focus(methods[0]);
      assert.equal(await search.inputValue(),"PageController.list");
      await tab("flows","API и события");
      await search.fill("GET /pages");
      await page.getByLabel("Тип объекта",{exact:true}).selectOption("route");
      const matching=rows.filter({has:page.getByText("GET /pages",{exact:true})});
      assert.equal(await matching.count(),4);
      assert.deepEqual((await matching.locator(".catalog-project").allTextContents()).sort(),["archive","catalog","cms","gateway"]);
      for(const row of await matching.all()) assert.match(await row.innerText(),/src\/main.ts/);
      await screen("Flow list");
      const target="cms::route:GET:/pages";
      await rows.locator("strong").first().waitFor();
      await page.locator('[data-id="'+target+'"]').click();
      await button("В избранное").click();
      await page.locator(".lib-detail > .catalog-project").getByText("cms",{exact:true}).waitFor();
      await page.reload();
      await button("К списку").click();
      await focus(target);
      assert.equal(await search.inputValue(),"GET /pages");
      assert.equal(await page.getByLabel("Тип объекта",{exact:true}).inputValue(),"route");
      await matching.first().click();
      await button("К списку").click();
      await tab("saved","Избранное");
      assert.equal((await ids()).length,3);
      await button(/^Недавние/).click();
      const before=await ids();
      await rows.last().click();
      await page.locator(".lib-detail").waitFor();
      await page.goBack();
      await focus(before.at(-1));
      assert.deepEqual(await ids(),before);
      await screen("Recent objects");
      await button(/^Закладки/).click();
      await page.getByLabel("Проект",{exact:true}).selectOption("cms");
      await page.getByLabel("Тип объекта",{exact:true}).selectOption("route");
      await search.fill("main.ts");
      assert.deepEqual(await ids(),[target]);
      await page.reload();
      await rows.first().waitFor();
      assert.equal(await search.inputValue(),"main.ts");
      await button("Снять закладки").click();
      await button("Отмена").click();
      assert.deepEqual(await ids(),[target]);
      await button("Снять закладки").click();
      await page.locator(".catalog-confirm").getByRole("button",{name:"Снять закладки"}).click();
      assert.deepEqual(await ids(),[]);
      await button("Сбросить фильтры").click();
      await button(/^Закладки/).click();
      assert.deepEqual(await ids(),[methods[0]]);
      await button(/^Недавние/).click();
      assert.equal((await ids()).length,3);
      await search.fill("no-result-here");
      assert.deepEqual(await ids(),[]);
      await search.press("Escape");
      assert.equal(await search.inputValue(),"");
      await page.getByLabel("Проект",{exact:true}).selectOption("cms");
      await button("Очистить недавние").click();
      await page.locator(".catalog-confirm").getByRole("button",{name:"Очистить недавние"}).click();
      await button("Сбросить фильтры").click();
      assert.equal((await ids()).length,2);
      assert.equal((await ids()).includes(target),false);
      await button(/^Закладки/).click();
      assert.deepEqual(await ids(),[methods[0]]);
      assert.deepEqual(errors,[]);
      console.log("Scoped search, duplicate names, bookmark and recent history",width);
    } catch(e) {
      await page.screenshot({path:resolve(out,"catalog-list-error.png")});
      throw e;
    } finally {await page.close();}
  }
}
