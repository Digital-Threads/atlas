import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { scanSource } from "./fixtures/scan-source.mjs";
import { methodFiles } from "./fixtures/methods.mjs";

export async function checkMethods(browser) {
  const {outputPath}=await scanSource(methodFiles);
  const url=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
  for (const width of [1280,390,320]) {
    const page=await browser.newPage({locale:"ru-RU",viewport:{width,height:840},offline:true,reducedMotion:"reduce"});
    page.setDefaultTimeout(6500);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(!r.url().startsWith("file:"))errors.push("network")});
    const detail=page.getByLabel("Обоснование");
    const headingVisible=async ()=>{
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      assert.ok(await detail.evaluate(el=>{
        const header=el.querySelector("h2").getBoundingClientRect(), panel=el.getBoundingClientRect();
        return header.top>=panel.top && header.bottom<=panel.bottom;
      }),"The caller must see why the trace stops or which provider was selected");
    };
    const open=async (name,step)=>page.goto(url+"#"+new URLSearchParams({route:"route:GET:/demo/"+name,step}));
    try {
      await open("external","0");
      const scope=detail.locator(".analysis-scope");
      await scope.locator("summary").click();
      await scope.getByRole("button",{name:/LoggerService.send.*Внешняя библиотека/}).click();
      await detail.getByText(/Код использует пакет account-sdk/).waitFor();
      await detail.locator(".source .line.current").filter({hasText:"this.log.send()"}).waitFor();
      assert.equal(await scope.getAttribute("open"),null);
      await headingVisible();
      assert.equal(await detail.getByRole("button",{name:"Реализация"}).count(),0);
      for(const [route,label] of [["contract","Только тип"],["missing","Метод не найден"],["port","Метод"]]){
        await open(route,"2");
        await detail.locator(".eyebrow").filter({hasText:label}).waitFor();
        assert.equal(await detail.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      }
      await detail.getByRole("note",{name:"Привязка NestJS"}).filter({hasText:"src/app.module.ts · L6"}).waitFor();
      await headingVisible();
      await detail.getByRole("button",{name:"Реализация"}).click();
      await detail.locator(".source .line.current").filter({hasText:"bound"}).waitFor();
      await detail.getByRole("button",{name:"Место вызова"}).click();
      await detail.locator(".source .line.current").filter({hasText:"this.port.lookup()"}).waitFor();
      await page.reload();
      await detail.locator(".source .line.current").filter({hasText:"this.port.lookup()"}).waitFor();
      assert.deepEqual(errors,[]);
      console.log("AN01 · method boundaries, provider and call/implementation switch",width);
    } finally {await page.close();}
  }
}
