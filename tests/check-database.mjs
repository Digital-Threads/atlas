import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {serveViewer} from "../dist/index.js";
import {scanSource} from "./fixtures/scan-source.mjs";
import {databaseFiles} from "./fixtures/database.mjs";

export async function checkDatabase(browser,out,single,empty) {
  const {outputPath}=await scanSource(databaseFiles(180));
  const disk=dir=>pathToFileURL(resolve(dir,"viewer/system.html")).href;
  const server=await serveViewer(resolve(single,"viewer"),0,"system.html");
  const host="http://127.0.0.1:"+server.address().port+"/";
  try {
    for(const width of [1280,390,360,768,1024,1440]) {
      const file=width<1000 || width===1280;
      const page=await browser.newPage({locale:"ru-RU",viewport:{width,height:width<760?844:width===768?1024:720},offline:file,reducedMotion:"reduce"});
      page.setDefaultTimeout(4000);
      const errors=[];
      page.on("request",r=>{if(!r.url().startsWith(host) && !r.url().startsWith("file:"))errors.push("external request");});
      page.on("pageerror",e=>errors.push(e.message));
      page.on("console",e=>{if(e.type()==="error") errors.push(e.text());});
      const button=name=>page.getByRole("button",{name,exact:true});
      const chart=page.locator(".db-scene");
      const panel=page.locator(".db-panel");
      const heading=name=>panel.locator("h2").getByText(name,{exact:true}).waitFor();
      const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
      const snap=async label=>{
        await page.mouse.move(0,0);
        await settle();
        await page.screenshot({path:resolve(out,label+"-"+width+".png")});
      };
      const table=async text=>{
        await button("Выбрать таблицу").click();
        const field=page.getByLabel("Найти таблицу");
        await field.fill(text);
        await field.press("Enter");
        await page.locator(".db-picker").waitFor({state:"detached"});
      };
      const visible=async ()=>{
        await chart.locator(".react-flow__edge").first().waitFor();
        await settle();
        assert.equal(await chart.locator(".db-card").count(),2);
        assert.ok(await chart.locator(".db-card").evaluateAll(cards=>cards.every(c=>{
          const r=c.getBoundingClientRect(),p=c.closest(".db-scene").getBoundingClientRect();
          return r.left>=p.left && r.top>=p.top && r.right<=p.right && r.bottom<=p.bottom &&
            c.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        })));
        assert.ok(await page.locator(".db-screen,.db-panel,.db-toolbar").evaluateAll(els=>els.every(e=>e.scrollWidth<=e.clientWidth+1)));
      };
      try {
        const base=file?disk(single):host;
        await page.goto(base);
        await page.locator(".lib-stats button").filter({hasText:"Таблицы"}).click();
        await chart.locator(".db-card").first().waitFor();
        assert.match(await button("Выбрать таблицу").innerText(),/12/);
        await visible();
        await snap("erd");
        await table("table:profiles");
        await heading("profiles");
        await visible();
        const first=await panel.locator(".db-fact").innerText();
        await button("Следующая связь").click();
        assert.notEqual(await panel.locator(".db-fact").innerText(),first);
        const second=await panel.locator(".db-fact").innerText();
        await page.reload();
        await heading("profiles");
        assert.equal(await panel.locator(".db-fact").innerText(),second);
        await panel.getByRole("button",{name:"К таблице public.users"}).click();
        await heading("users");
        await panel.locator(".db-fact").getByText(/Входящая/).first().waitFor();
        await page.goBack();
        await heading("profiles");
        await button("Ключи").click();
        await panel.getByText("profiles_user_id_unique",{exact:false}).first().waitFor();
        await panel.getByText("profiles_display_name_check",{exact:false}).first().waitFor();
        await table("table:User");
        await heading("User");
        await button("Кто читает и меняет данные").click();
        const requests=panel.locator(".table-requests");
        const results=requests.locator(".access-results");
        await requests.getByRole("button",{name:/Чтение · 7/}).waitFor();
        await results.getByRole("button",{name:/DELETE/}).click();
        await page.locator('.source .line.current[data-line="16"]').filter({hasText:"findMany"}).waitFor();
        await page.goBack();
        const write=requests.getByRole("button",{name:/Запись · 1/});
        await write.click();
        await results.getByRole("button",{name:/POST/}).press("Enter");
        await page.locator('.source .line.current[data-line="12"]').filter({hasText:"user.create"}).waitFor();
        await button("Открыть таблицу User").click();
        await write.waitFor();
        assert.equal(await write.getAttribute("aria-pressed"),"true");
        await page.goBack();
        await page.locator('.source .line.current[data-line="12"]').waitFor();
        await page.goBack();
        await write.waitFor();
        assert.equal(await write.getAttribute("aria-pressed"),"true");
        await panel.getByText("src/users.service.ts · L12").waitFor();
        await snap("erd-code");
        await panel.getByText("src/users.service.ts · L12").click();
        await page.locator(".lib-code .highlight").filter({hasText:"prisma.user.create"}).waitFor();
        await page.goBack();
        await panel.getByText("src/users.service.ts · L16").click();
        await page.locator(".lib-code .highlight").filter({hasText:"prisma.user.findMany"}).waitFor();
        await page.goBack();
        await button("Связи").click();
        await panel.locator(".lib-row").filter({hasText:"Ассоциация"}).click();
        await panel.getByText(/без собственного FK/).waitFor();
        await button("Все объекты").click();
        await page.getByLabel("Тип объекта").selectOption("table");
        await page.locator(".lib-results").getByText("Найдено 12").waitFor();
        await page.goto(disk(outputPath)+"#tab=data");
        await button("Выбрать таблицу").click();
        await page.locator(".db-picker").getByText("186 из 186").waitFor();
        const field=page.getByLabel("Найти таблицу");
        await field.fill("orders");
        await field.press("Enter");
        assert.equal(await page.locator(".db-picker .lib-row").count(),2);
        await snap("erd-picker");
        await page.getByLabel("Схема таблицы").selectOption("billing");
        await field.press("Enter");
        await heading("orders");
        await panel.locator(".lib-row").filter({hasText:"На себя"}).click();
        await visible();
        await panel.locator(".lib-row").filter({hasText:"buyer_id"}).click();
        await visible();
        await snap("erd-orders");
        await table("bulk.t179");
        await heading("t179");
        await panel.getByText(/не найдены/).waitFor();
        await button("Код").click();
        await requests.getByText(/нет перехода/).waitFor();
        assert.equal(await results.count(),0);
        await table("author_id");
        await heading("posts");
        await visible();
        await panel.getByText("tenant_key, author_id",{exact:false}).first().waitFor();
        await panel.getByText("tenant_id, member_id",{exact:false}).first().waitFor();
        assert.deepEqual(await chart.locator('[data-id="left"] .db-match span').allTextContents(),["tenant_key","author_id"]);
        assert.deepEqual(await chart.locator('[data-id="right"] .db-match span').allTextContents(),["tenant_id","member_id"]);
        await snap("erd-composite");
        await chart.locator('[data-id="left"] .db-match').filter({hasText:"author_id"}).click();
        await page.locator(".lib-detail").getByText("В модели · author").waitFor();
        await page.goBack();
        await visible();
        await button("Поля").click();
        await panel.getByText("В модели · author").waitFor();
        await button("Ключи").click();
        await panel.getByText(/by_author/).waitFor();
        await button("Уменьшить схему").click();
        await button("Вернуть масштаб схемы").filter({hasText:"80%"}).waitFor();
        await button("Вернуть масштаб схемы").click();
        await button("Вернуть масштаб схемы").filter({hasText:"100%"}).waitFor();
        await button("Увеличить схему").click();
        await button("Вернуть масштаб схемы").filter({hasText:"120%"}).waitFor();
        await button("Вся связь").click();
        await visible();
        if(width===1280) {
          await page.setViewportSize({width:390,height:844});
          await visible();
          await page.goto(disk(empty)+"#tab=data");
          await page.getByText(/Таблицы в этой области не найдены/).waitFor();
          await button("Открыть каталог данных").click();
          await page.getByLabel("Тип объекта").waitFor();
        }
        assert.deepEqual(errors,[]);
        console.log("ERD, catalog, both FK directions, source and history",width,file?"file":"HTTP","OK");
      } catch(e) {
        console.error(errors);
        await snap("db-error");
        throw e;
      } finally {await page.close();}
    }
  } finally {server.close();}
}
