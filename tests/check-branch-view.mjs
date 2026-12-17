import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {scanSource} from "./fixtures/scan-source.mjs";
import {accessibility} from "./accessibility.mjs";

export async function checkBranchView(browser,out) {
  const calls=n=>Array.from({length:n-2},(_,i)=>"this.record("+i+");").join("\n");
  const {outputPath}=await scanSource({"src/main.ts":`@Controller("tree")
    class TreeController {
      @Get("short") short(){ ${calls(40)} }
      @Get("many") many(){ ${calls(250)} }
      @Get("more") more(){ ${calls(333)} }
      record(n:number){return n;}
    }`});
  const base=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
  for(const [width,height,route,count] of [[1366,820,"short",40],[320,690,"many",250],[390,844,"more",333]]) {
    const page=await browser.newPage({locale:"ru-RU",offline:true,viewport:{width,height},reducedMotion:"reduce",hasTouch:width<500});
    page.setDefaultTimeout(7500);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(!r.url().startsWith("file:"))errors.push(r.url())});
    const button=name=>page.getByRole("button",{name,exact:true});
    const key=k=>page.keyboard.press(k);
    const current=page.locator(".steps [aria-current=step]");
    const canvas=page.locator(".canvas");
    const verify=async (mode,number,zoom,total)=>{
      await page.waitForFunction(({mode,number,zoom,total})=>{
        const root=document.querySelector(".canvas");
        if(root?.dataset.view!==mode || root.querySelectorAll(".react-flow__node").length!==total)return false;
        const el=root.querySelector(".react-flow__node.selected");
        if(el?.dataset.id!==String(number-1))return false;
        const view=root.querySelector(".react-flow__viewport");
        const r=el.getBoundingClientRect(),box=root.querySelector(".surface").getBoundingClientRect();
        const level=new DOMMatrix(getComputedStyle(view).transform).a;
        return Math.abs(level-zoom)<.001 && r.left>=box.left && r.right<=box.right && r.top>=box.top && r.bottom<=box.bottom &&
          el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      },{mode,number,zoom,total});
      assert.equal(await current.locator("b").textContent(),String(number));
      assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("step"),String(number-1));
      assert.ok(await canvas.evaluate(el=>el.clientWidth>=el.scrollWidth-1));
      assert.ok(await page.evaluate(()=>innerWidth===document.documentElement.scrollWidth));
    };
    try {
      await page.goto(base+"#"+new URLSearchParams({route:"route:GET:/tree/"+route,step:"3"}));
      if(width<1161)await button("Карта").click();
      await verify("branch",4,1,3);
      assert.match(await page.locator(".react-flow__node.selected .node-card").getAttribute("title"),/ · L\d+$/);
      await button("Найти шаг").press("Enter");
      const dialog=page.getByRole("dialog",{name:"Найти шаг"});
      const input=dialog.getByRole("searchbox");
      await input.fill(String(count));
      if(count>320) {
        await dialog.getByText(/Совпадений нет/).waitFor();
        await button("Загрузить ещё шаги").click();
      }
      await input.press("Enter");
      await verify("branch",count,1,3);
      await button("Уменьшить").press("Enter");
      await button("Все шаги").press("Enter");
      await verify("tree",count,.8,count);
      await button("Развернуть карту").press("Enter");
      await verify("tree",count,.8,count);
      await key("Escape");
      await button("Ветка").press("Enter");
      await verify("branch",count,.8,3);
      await button("Сменить направление").press("Enter");
      await page.setViewportSize({width:width===320 ? 768 : width+80,height:height+60});
      await verify("branch",count,.8,3);
      await page.setViewportSize({width,height});
      const shared=page.url();
      assert.equal(new URL(shared).hash.includes("zoom=0.8"),true);
      await page.goto("about:blank");
      await page.goto(shared);
      if(width<1161) await button("Карта").click();
      await verify("branch",count,.8,3);
      await button("Вся цепочка").click();
      await page.waitForFunction(n=>{
        const rect=document.querySelector(".surface").getBoundingClientRect();
        const nodes=[...document.querySelectorAll(".canvas .react-flow__node")];
        return nodes.length===n && nodes.every(el=>{
          const r=el.getBoundingClientRect();
          return r.width>0 && r.left>=rect.left-1 && r.right<=rect.right+1 && r.top>=rect.top-1 && r.bottom<=rect.bottom+1;
        });
      },count);
      await button("Ветка").click();
      await verify("branch",count,.8,3);
      await button("К вызывающему шагу 2").click();
      await button("Вызовы · "+(count-2)).click();
      const children=page.getByRole("dialog",{name:"Вызовы из шага 2"});
      await children.getByRole("searchbox").fill("main.ts");
      await key("ArrowDown");
      await key("Enter");
      await verify("branch",4,.8,3);
      await key("End");
      await verify("branch",count,.8,3);
      await key("Home");
      await verify("branch",1,.8,count);
      await key("ArrowDown");
      await key("ArrowDown");
      await verify("branch",3,.8,3);
      await button("Найти шаг").click();
      await input.fill("record");
      if(width===1366)await accessibility(page,"Search steps");
      await key("Escape");
      await verify("branch",3,.8,3);
      if(width===1366)await accessibility(page,"Focused branch");
      assert.deepEqual(errors,[]);
      console.log("UX09 · branch, tree, zoom, fit, resize, keyboard and search",width,count);
    } catch (e) {
      console.error(errors);
      await page.screenshot({path:resolve(out,"tree-error-"+width+".png")});
      throw e;
    } finally {await page.close();}
  }
}
