import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { serveViewer } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";

export async function checkJourney(browser,out,single,system) {
  const disk=dir=>pathToFileURL(resolve(dir,"viewer/system.html")).href;
  const server=await serveViewer(resolve(single,"viewer"),0,"system.html");
  const host="http://127.0.0.1:"+server.address().port+"/";
  try {
    for(const width of [1280,390,360,768,1440]) {
      const http=width===768 || width===1440;
      const base=http?host:disk(single);
      const page=await browser.newPage({locale:"ru-RU",viewport:{width,height:width<=760?844:720},offline:!http,reducedMotion:"reduce"});
      page.setDefaultTimeout(4500);
      const errors=[];
      page.on("request",r=>{if(!r.url().startsWith(host) && !r.url().startsWith("file:"))errors.push("external request");});
      page.on("pageerror",e=>errors.push(e.message));
      page.on("console",e=>{if(e.type()==="error") errors.push(e.text());});
      const button=name=>page.getByRole("button",{name,exact:true});
      const panel=page.locator(".journey-panel");
      const chart=page.locator(".journey-scene");
      const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
      const snap=async name=>{
        await settle();
        await page.mouse.move(1,1);
        await page.screenshot({path:resolve(out,name+"-"+width+".png")});
      };
      const visible=async name=>{
        await panel.locator("h2").getByText(name,{exact:true}).waitFor();
        await page.waitForFunction(()=> {
          const el=document.querySelector(".journey-scene .react-flow__node.selected");
          if(!el) return false;
          const r=el.getBoundingClientRect(),v=el.closest(".journey-scene").getBoundingClientRect();
          return r.left>=v.left && r.top>=v.top && r.right<=v.right && r.bottom<=v.bottom &&
            el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        });
        assert.ok(await page.locator(".journey,.journey-settings,.journey-panel,.journey-pair").evaluateAll(list=>
          list.every(el=>el.scrollWidth<=el.clientWidth+1)));
      };
      const direction=page.getByLabel("Направление пути");
      const depth=page.getByLabel("Глубина пути");
      const choose=async (name,text)=>{
        await button(name).click();
        const search=page.getByRole("searchbox",{name:"Найти объект"});
        await search.fill(text);
        await search.press("Enter");
        await page.locator("dialog.point-search").waitFor({state:"detached"});
      };
      try {
        await page.goto(base);
        await page.locator(".lib-stats").waitFor();
        if(await page.locator(".lib-tabs").isVisible()) await page.locator(".lib-tabs").getByRole("button",{name:"Путь А–Б",exact:true}).click();
        else await page.getByLabel("Раздел").selectOption("path");
        assert.equal(await chart.count(),0);
        await button("Показать пример").click();
        await visible("User");
        await snap("path");
        assert.equal(await chart.locator(".react-flow__edge").count(),4);
        assert.equal(await chart.locator(".react-flow__node").count(),5);
        await button("Назад по пути").click();
        await visible("PrismaService.user.create");
        await panel.locator(".journey-proof").getByText("src/users.service.ts · L12").click();
        await page.locator(".lib-code .highlight").filter({hasText:"prisma.user.create"}).waitFor();
        await page.goBack();
        await visible("PrismaService.user.create");
        await button("Вперёд по пути").press("Enter");
        await visible("User");
        await button("Поменять точки местами").click();
        await page.getByText("Путь не найден",{exact:true}).waitFor();
        await button("Искать в обе стороны").click();
        await visible("POST /api/users");
        await panel.getByText("Обратный обход").waitFor();
        // The original caller remains the arrow source after reverse traversal.
        await page.waitForFunction(()=>{
          const node=document.querySelector('.journey-scene .react-flow__node[data-id="4"]');
          const edge=document.querySelector('.journey-scene [data-id="hop-4"] .react-flow__edge-path');
          if(!node || !edge) return false;
          const r=node.getBoundingClientRect(), m=edge.getScreenCTM();
          const start=edge.getPointAtLength(0).matrixTransform(m);
          return start.x>=r.left-3 && start.y>=r.top-3 && start.x<=r.right+3 && start.y<=r.bottom+3;
        });
        await direction.selectOption("incoming");
        await visible("POST /api/users");
        await page.reload();
        await visible("POST /api/users");
        assert.equal(await direction.inputValue(),"incoming");
        await depth.selectOption("1");
        await page.getByText("Достигнут предел глубины",{exact:true}).waitFor();
        await button("Снять ограничение глубины").click();
        await visible("POST /api/users");
        await button("Фильтры связей").click();
        await page.getByLabel("Операции с данными").uncheck();
        await button("Применить").click();
        await page.getByText("Путь не найден",{exact:true}).waitFor();
        await button("Сбросить фильтры").click();
        await visible("POST /api/users");
        await choose("Выбрать начало","POST /api/users");
        await panel.getByText(/Точки совпадают/).waitFor();
        await direction.selectOption("outgoing");
        await choose("Выбрать цель","table:User");
        await visible("User");
        await button("Выбрать цель").click();
        await page.keyboard.press("Escape");
        await visible("User");
        await button("Трассировка").click();
        await page.locator(".trace-summary").click();
        await page.locator(".journey-list button:focus").waitFor();
        await panel.locator(".lib-row").filter({hasText:"PrismaService.user.create"}).first().click();
        await visible("PrismaService.user.create");
        await page.locator(".trace-summary").click();
        await panel.locator(".lib-row").filter({hasText:"api.example.com"}).first().click();
        await page.locator(".journey-proof").getByText("src/users.service.ts · L10").waitFor();
        await visible("api.example.com");
        await snap("trace");
        if(width===1280) {
          await page.setViewportSize({width:390,height:844});
          await visible("api.example.com");
          await page.setViewportSize({width:1280,height:720});
          await visible("api.example.com");
          await chart.locator('.react-flow__edge[data-id="hop-2"] text').click();
          await visible("UsersService.create");
          await button("Вертикальная раскладка").click();
          await visible("UsersService.create");
        }
        await page.goto(disk(system)+"#tab=map");
        await button("Между точками").click();
        await visible("PageController.list");
        await panel.locator(".journey-proof").getByText("gateway/src/main.ts · L7").waitFor();
        await button("Выбрать начало").click();
        const search=page.getByRole("searchbox",{name:"Найти объект"});
        await search.fill("GET /pages");
        await search.press("Enter");
        await page.locator(".point-list button").first().waitFor();
        const addresses=await page.locator(".point-list button small").allTextContents();
        assert.ok(addresses.some(s=>s.startsWith("gateway · src/main.ts")));
        await snap("point-search");
        await page.getByLabel("Проект точки").selectOption("gateway");
        await page.locator(".point-list button").first().click();
        await visible("PageController.list");
        assert.equal(await chart.locator(".react-flow__node").count(),3);
        await page.goto(base+"#tab=map&root="+encodeURIComponent("method:UsersService.create")+"&pick=center");
        await page.locator(".topo-chart .atlas-core.selected").getByText("UsersService.create").click();
        await button("Начать здесь").click();
        await page.locator(".topo-points").getByText("UsersService.create").first().waitFor();
        await page.locator(".topo-list .lib-row").filter({hasText:"PrismaService.user.create"}).click();
        await button("В центр").click();
        await page.locator(".topo-chart .atlas-core").getByText("PrismaService.user.create").waitFor();
        await page.locator(".topo-list .lib-row").filter({hasText:"Запись"}).first().click();
        await button("Построить путь").click();
        await visible("User");
        assert.equal(await chart.locator(".react-flow__node").count(),3);
        await page.goBack();
        await button("Отменить выбор начала").click();
        await button("Начать здесь").waitFor();
        if(width===1280) await longChain(page,visible,button,disk);
        assert.deepEqual(errors,[]);
        console.log("Path, trace, filters, history, input and source",width,http?"HTTP":"file","OK");
      } catch(error) {
        console.error(errors);
        await snap("journey-error");
        throw error;
      } finally {await page.close();}
    }
  } finally {server.close();}
}

async function longChain(page,visible,button,disk) {
  const actions=Array.from({length:40},(_,i)=>"step"+i+"() { this.step"+((i+1)%40)+"(); }");
  const fixture=await scanSource({"src/main.ts":'import { Injectable } from "@nestjs/common"; @Injectable() class ChainService { '+actions.join(" ")+' }'});
  const params=new URLSearchParams({tab:"path",from:"method:ChainService.step0",to:"method:ChainService.step39",depth:"all"});
  await page.goto(disk(fixture.outputPath)+"#"+params);
  await visible("ChainService.step39");
  await button("Вертикальная раскладка").click();
  await visible("ChainService.step39");
  await button("Вписать путь").click();
  await page.waitForFunction(()=>{
    const area=document.querySelector(".journey-scene").getBoundingClientRect();
    const cards=[...document.querySelectorAll(".journey-scene .react-flow__node")];
    return cards.length===40 && cards.every(card=>{
      const r=card.getBoundingClientRect();
      return r.x>=area.x && r.y>=area.y && r.bottom<=area.bottom && r.right<=area.right;
    });
  });
  await button("Увеличить путь").click();
  await visible("ChainService.step39");
  await page.setViewportSize({width:768,height:1024});
  await visible("ChainService.step39");
  await page.setViewportSize({width:1024,height:768});
  await visible("ChainService.step39");
}
