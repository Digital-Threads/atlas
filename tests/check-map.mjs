import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { serveViewer } from "../dist/index.js";

const settle=page=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
export async function checkMap(browser,out,system,single) {
  const server=await serveViewer(resolve(system,"viewer"),0,"system.html");
  const base="http://127.0.0.1:"+server.address().port+"/";
  const offline=dir=>pathToFileURL(resolve(dir,"viewer/system.html")).href;
  try {
    for (const width of [1280,390,360,768,1024]) {
      const http=width===1024;
      const page=await browser.newPage({locale:"ru-RU",viewport:{width,height:width>760?720:844},offline:!http,reducedMotion:"reduce"});
      page.setDefaultTimeout(4500);
      const errors=[];
      page.on("request",r=>{if (!r.url().startsWith("file:")&&!r.url().startsWith(base)) errors.push(r.url());});
      page.on("pageerror",e=>errors.push(e.message));
      page.on("console",e=>{if(e.type()==="error")errors.push(e.text());});
      const button=name=>page.getByRole("button",{name,exact:true});
      const center=page.locator(".topo-chart .atlas-core");
      const screenshot=async label=>{
        await settle(page);
        await page.mouse.move(0,0);
        await page.screenshot({path:resolve(out,label+"-"+width+".png")});
        assert.ok(await page.locator(".topo-chart .react-flow__node").evaluateAll(nodes=>nodes.length>1 && nodes.every(e=>{
          const r=e.getBoundingClientRect(),b=e.closest(".topo-chart").getBoundingClientRect();
          return r.left>=b.left && r.right<=b.right && r.top>=b.top && r.bottom<=b.bottom &&
            e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        })),label+" "+width);
        assert.ok(await page.locator(".topology,.topo-panel").evaluateAll(els=>els.every(e=>e.scrollWidth<=e.clientWidth+1)));
      };
      try {
        await page.goto(http?base:offline(system));
        if (width===1280) await page.locator(".lib-tabs").getByRole("button",{name:"Карта",exact:true}).click();
        else await button("На карте").click();
        await center.getByText("gateway").waitFor();
        await page.locator(".topo-chart .react-flow__edge-text").getByText("gRPC",{exact:true}).first().waitFor();
        await screenshot("topology");
        await button("Оформление карты").click();
        await button("Лагуна").click();
        await button("Применить").click();
        await page.locator("dialog.appearance").waitFor({state:"detached"});
        assert.equal(await page.locator("html").getAttribute("data-palette"),"teal");
        const chart=page.locator(".topo-chart");
        if (width===1280) {
          const bounds=await chart.boundingBox();
          const original=await center.boundingBox();
          const x=bounds.x+170, y=bounds.y+48;
          await page.mouse.move(x,y);
          await page.mouse.down();
          await page.mouse.move(x+40,y+32,{steps:6});
          await page.mouse.up();
          await settle(page);
          const moved=await center.boundingBox();
          assert.ok(moved.x-original.x>32 && moved.y-original.y>25);
          await page.mouse.wheel(0,-110);
          await page.waitForFunction(()=>Number.parseInt(document.querySelector('.topology [aria-label="Вернуть центр"]').textContent)>100);
          await chart.locator(".react-flow__minimap").waitFor();
          await button("Вернуть центр").click();
          await settle(page);
          assert.ok(Math.abs((await center.boundingBox()).x-original.x)<1);
        }
        const incoming=chart.locator('.react-flow__edge[aria-label*="Входящая cms"]');
        await incoming.locator("text").click();
        await page.locator(".topo-context h2").getByText("cms → gateway").waitFor();
        await chart.locator('.react-flow__node[aria-label*="Исходящая catalog"]').press("Enter");
        await page.locator(".topo-context h2").getByText("gateway → catalog").waitFor();
        await page.locator(".topo-panel .lib-facts").getByText("gateway/src/main.ts · L7").click();
        await page.locator(".lib-code .highlight").filter({hasText:"rpc.list("}).waitFor();
        await page.goBack();
        await page.locator(".topo-panel .lib-facts").getByText(/catalog\.proto/).waitFor();
        await page.getByLabel("Сервис в центре").selectOption("cms");
        await page.locator(".topo-list .lib-row").filter({hasText:"mail"}).click();
        const expand=button("Раскрыть · 3");
        await expand.waitFor();
        await settle(page);
        const before=await center.boundingBox();
        const count=await chart.locator(".topo-node").count();
        await expand.click();
        await button("Свернуть · 3").waitFor();
        await settle(page);
        const after=await center.boundingBox();
        assert.ok(Math.abs(after.x-before.x)<1 && Math.abs(after.y-before.y)<1);
        assert.ok(await chart.locator(".topo-node").count()>=count);
        await chart.locator(".react-flow__node.selected").getByText("mail").waitFor();
        if (width===1280) assert.equal(await chart.locator(".topo-node").count(),count+2);
        await page.locator(".topo-list .lib-row").filter({hasText:"audit"}).click();
        await page.getByText(/Группа audit/).waitFor();
        await page.reload();
        await button("Свернуть · 3").waitFor();
        await page.getByText(/Группа audit/).waitFor();
        await screenshot("expanded");
        await button("Свернуть · 3").click();
        await button("Уменьшить карту").click();
        await button("Вернуть центр").filter({hasText:"80%"}).waitFor();
        await button("Вернуть центр").click();
        await button("Вернуть центр").filter({hasText:"100%"}).waitFor();
        await button("Увеличить карту").click();
        await button("Вернуть центр").filter({hasText:"120%"}).waitFor();
        await button("Найти выбранный объект").click();
        await settle(page);
        assert.ok(await chart.locator(".react-flow__node.selected").evaluate(e=>{
          const r=e.getBoundingClientRect(),b=e.closest(".topo-chart").getBoundingClientRect();
          return r.left>=b.left && r.right<=b.right && r.top>=b.top && r.bottom<=b.bottom;
        }));
        const camera=()=>chart.locator(".react-flow__viewport").evaluate(e=>getComputedStyle(e).transform);
        const beforeJump=await camera();
        await button("В центр").click();
        await center.getByText("events").waitFor();
        await page.goBack();
        await center.getByText("cms").waitFor();
        await button("Вернуть центр").filter({hasText:"120%"}).waitFor();
        assert.equal(await camera(),beforeJump);
        await page.getByLabel("Сервис в центре").selectOption("archive");
        await page.getByText(/Переходов между сервисами не найдено/).waitFor();
        await page.goto(offline(single)+"#tab=data&id=table%3AUser");
        await button("На карте").click();
        await center.getByText("User",{exact:true}).waitFor();
        await page.locator(".topo-list .lib-row").filter({hasText:"Запись"}).first().click();
        await page.locator(".topo-context").getByText("Запись").waitFor();
        await button("В центр").click();
        await page.locator(".topo-heading .btn-link:not(.topo-more)").click();
        await page.locator(".lib-detail h2").waitFor();
        assert.deepEqual(errors,[]);
        console.log("Topology",width,http?"HTTP":"file","OK");
      } catch(e) {
        await page.screenshot({path:resolve(out,"map-error.png")});
        throw e;
      } finally {await page.close();}
    }
  } finally {server.close();}
}
