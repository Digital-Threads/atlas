import { checkReturn } from "./check-return.mjs";
import { checkFiles } from "./check-files.mjs";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { queryInventory, scanProject } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";
import { smallCases } from "./fixtures/analyzer-cases.mjs";

const location=output=>pathToFileURL(resolve(output,"viewer/system.html")).href;
const path="tab=path&from=inventory::route:POST:/api/users&to=inventory::table:User";
const database="tab=data&root=inventory::table:User";
const pages=[
  ["home",".lib-wire"],["modules",".module-list .lib-results button"],["flows",".lib-results button"],
  ["code",".lib-results button"],["data",".db-scene .db-card"],["map",".topo-chart .react-flow__node"],["path",".journey-pair"],
  ["infra",".ops .data-list [data-id]"],["quality",".quality .data-list [data-id]"],["saved",".lib-results"],
];

export async function checkSystem(browser,out,viewer,host) {
  await checkReturn(browser,out,viewer);
  for(const offline of [true,false]) {
    const width=offline?390:1280;
    const page=await browser.newPage({locale:"ru-RU",offline,viewport:{width,height:offline?844:720},reducedMotion:"reduce"});
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on("request",r=>{if(!r.url().startsWith("file:") && !r.url().startsWith(host)) errors.push("Network");});
    page.on("pageerror",e=>errors.push(e.message));
    page.on("console",e=>{if(e.type()==="error") errors.push(e.text());});
    const base=offline?pathToFileURL(resolve(viewer,"index.html")).href:host;
    const button=name=>page.getByRole("button",{name,exact:true});
    const open=async hash=>{
      await page.goto(base+"#"+hash);
      await page.reload();
    };
    try {
      await page.goto(base);
      await page.locator(".lib-wire").waitFor();
      assert.ok(!/unsafe-eval/.test(await page.locator("meta[http-equiv=Content-Security-Policy]").getAttribute("content")));
      for (const [tab,selector] of pages) {
        if (offline) await page.getByLabel("Раздел",{exact:true}).selectOption(tab);
        else await page.locator(".lib-tabs button").nth(pages.findIndex(p=>p[0]===tab)).click();
        await page.locator(selector).first().waitFor();
        await page.reload();
        await page.locator(selector).first().waitFor();
        assert.equal(new URL(page.url()).hash.includes("tab="+tab),true);
        assert.ok(await page.evaluate(()=>window.__ATLAS_CATALOG__.revision===window.__ATLAS_FLOW__.snapshot));
      }
      // Compare IDs behind the displayed counts, including same-named objects in different projects.
      const counts={service:8,provider:14,library:18,external_api:4,package:1,table:12,model:2,entity:4};
      for (const [type,total] of Object.entries(counts)) {
        const tab=["table","model","entity"].includes(type) ? "data" : "code";
        if (type==="service" || type==="table") await open("tab="+tab+"&project=inventory&type="+type);
        else await page.getByLabel("Тип объекта",{exact:true}).selectOption(type);
        const list=page.locator(".lib-results");
        await list.getByText("Найдено "+total,{exact:true}).waitFor();
        const expected=await page.evaluate(type=>window.__ATLAS_CATALOG__.nodes
          .filter(n=>n.project==="inventory" && n.type===type).map(n=>n.id).sort(),type);
        assert.equal(expected.length,total);
        assert.deepEqual(await list.locator("button[data-id]").evaluateAll(rows=>rows.map(row=>row.dataset.id).sort()),expected);
      }
      console.log("R06 visible counts and exact ID sets",width);
      await checkFiles(page,base,width,out);
      const lane=page.locator(".delivery");
      await open("tab=flows&id=inventory::message_topic:orders.created");
      await lane.getByText(/OrderEventsConsumer.handleOrder/).waitFor();
      await button("Назад по сообщению").click();
      await lane.locator(".delivery-source").click();
      await page.locator(".lib-code .highlight").filter({hasText:"kafka.emit"}).waitFor();
      await page.goBack();
      await button("Далее по сообщению").click();
      await button("Далее по сообщению").click();
      await lane.locator(".delivery-source").filter({hasText:"L27"}).waitFor();
      await lane.scrollIntoViewIfNeeded();
      await page.screenshot({path:resolve(out,"delivery-"+width+".png")});
      await lane.locator(".delivery-source").click();
      await page.locator(".lib-code .highlight").filter({hasText:"@EventPattern(ORDER_TOPIC)"}).waitFor();
      await page.locator(".lib-code").getByText(/handleOrder/).first().waitFor();
      await open("tab=flows&id=inventory::message_topic:orders.audit");
      await lane.getByText(/В снимке не найден/).first().waitFor();
      assert.ok(await button("Далее по сообщению").isDisabled());
      await open("tab=flows&id=events::message_topic:page.created");
      const recipients=page.getByLabel("Выбрать получателя");
      await recipients.waitFor();
      assert.equal(await recipients.locator("option").count(),3);
      await recipients.selectOption({index:2});
      await lane.locator(".delivery-source").waitFor();
      await page.reload();
      await lane.locator(".delivery-source").waitFor();
      await open("tab=flows&id=inventory::queue:email-jobs");
      await page.getByLabel("Имя задания").selectOption("send-email");
      await lane.getByText(/EmailProcessor.handleEmail/).waitFor();
      console.log("R10 message, send and receive source, missing and multiple handlers, queue job",width);
      await open("tab=path&from=orders::route:POST:/orders/draft&to=inventory::table:User");
      await page.getByText("Путь не найден",{exact:true}).waitFor();
      await open(path+"&depth=1");
      await button("Снять ограничение глубины").click();
      await page.locator(".journey-scene .react-flow__node.selected").waitFor();
      if(!offline) {
        let release;
        const paused=new Promise(done=>{release=done;});
        await page.route("**/catalog-data.js",async route=>{
          await paused;
          await route.fulfill({contentType:"text/javascript",body:'window.__ATLAS_CATALOG__={revision:"other",nodes:[],edges:[]}'});
        },{times:1});
        await page.reload({waitUntil:"commit"});
        await page.getByText("Загрузка каталога…").waitFor();
        release();
        await page.getByRole("alert").waitFor();
        assert.equal(await page.locator(".journey").count(),0);
        await button("Загрузить снова").click();
        await page.locator(".journey-panel").waitFor();
      }
      await page.addInitScript(()=>{window.ResizeObserver=undefined;});
      await open("tab=map");
      await button("К связям на карте").click();
      assert.ok(await page.locator(".topo-panel").evaluate(n=>document.activeElement===n));
      await page.locator(".topo-panel .lib-facts").getByText("gateway/src/main.ts · L7").click();
      await page.locator(".lib-code .highlight").filter({hasText:"rpc.list("}).waitFor();
      await page.goBack();
      await button("К связям на карте").waitFor();
      await open(path);
      await button("К точкам пути").click();
      await button("Назад по пути").click();
      await page.locator(".journey-list .lib-row").first().click();
      await page.locator(".journey-panel h2").filter({hasText:"POST"}).waitFor();
      await open(database);
      await button("К сведениям о таблице").click();
      await button("Код").click();
      await page.locator(".db-panel").getByText("inventory/src/users.service.ts · L12").click();
      await page.locator(".lib-code .highlight").waitFor();
      await open("route=inventory::route:POST:/api/users&step=1");
      if(offline) await button("Карта").click();
      await button("К шагам запроса").waitFor();
      await page.screenshot({path:resolve(out,"fallback-"+width+".png")});
      await button("К шагам запроса").click();
      await page.locator(".steps button").last().click();
      await page.locator("aside .source").waitFor();
      assert.deepEqual(errors,[]);
      console.log("R19 one snapshot, ten sections, recovery and four text fallbacks",width);
    } catch(e) {
      await page.screenshot({path:resolve(out,"system-error.png")});
      console.log(errors);
      throw e;
    } finally {await page.close();}
  }
  await checkRecovery(browser,viewer);
  await checkCoverage(browser,out);
}

async function checkRecovery(browser,viewer) {
  const page=await browser.newPage({locale:"ru-RU",offline:true});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  try {
    await page.addInitScript(()=>{
      const Native=window.ResizeObserver;
      window.ResizeObserver=class extends Native {
        observe(node) {
          if(node.classList.contains("topo-chart")) {
            window.ResizeObserver=Native;
            throw new Error("Simulated drawing failure");
          }
          super.observe(node);
        }
      };
    });
    await page.goto(pathToFileURL(resolve(viewer,"system.html")).href+"#tab=map");
    await page.locator(".topo-main .graphic-fallback").waitFor();
    const selected=await page.locator(".topo-context h2").innerText();
    await page.locator(".topo-main .graphic-fallback button").last().click();
    await page.locator(".topo-chart .react-flow__node.selected").first().waitFor();
    assert.equal(await page.locator(".topo-context h2").innerText(),selected);
    assert.deepEqual(errors,[]);
    console.log("Renderer error isolated, retry kept selected peer");
  } finally {await page.close();}
}

async function checkCoverage(browser,out) {
  const page=await browser.newPage({locale:"ru-RU",offline:true,viewport:{width:1280,height:720}});
  page.setDefaultTimeout(5000);
  const root=await mkdtemp(resolve(tmpdir(),"atlas-overview-"));
  try {
    const empty=await scanProject({projectPath:root});
    await page.goto(location(empty.outputPath));
    await page.getByText("Файлов для анализа нет").waitFor();
    await page.getByLabel("Все разделы").selectOption("quality");
    await page.getByText(/Правила Atlas не выявили/).first().waitFor();
    await writeFile(resolve(root,"main.ts"),"export const hello = 1;");
    await scanProject({projectPath:root});
    await page.goto(location(empty.outputPath));
    await page.reload();
    await page.getByText("NestJS не обнаружен").waitFor();
    await page.getByRole("button",{name:"К файлам",exact:true}).click();
    await page.locator(".lib-results").getByText("main.ts",{exact:true}).first().waitFor();
    const ex=await scanSource(smallCases.extensions);
    await page.goto(location(ex.outputPath));
    await page.locator(".lib-stats button").filter({hasText:"GraphQL"}).click();
    await page.locator(".lib-results button").first().waitFor();
    assert.equal(await page.locator(".lib-results button").count(),3);
    await page.locator(".lib-results button").filter({hasText:"Mutation save"}).click();
    await page.getByRole("button",{name:"Разобрать запрос",exact:true}).click();
    await page.locator(".steps button").nth(1).click();
    await page.locator(".line.current[data-line='5']").filter({hasText:"write()"}).waitFor();
    const queue=ex.graph.nodes.find(n=>n.type==="queue");
    await page.goto(location(ex.outputPath)+"#tab=flows&id="+encodeURIComponent(queue.id));
    const job=page.getByLabel("Имя задания");
    await job.selectOption("audit");
    await page.getByRole("button",{name:"Далее по сообщению"}).click();
    await page.getByText(/Условная регистрация/).first().waitFor();
    await job.selectOption("other");
    assert.ok(await page.getByRole("button",{name:"Далее по сообщению"}).isDisabled());
    const apps=await scanSource(smallCases.apps);
    await page.goto(location(apps.outputPath));
    const filter=page.getByLabel("Приложение для HTTP и GraphQL");
    await filter.selectOption({label:"store"});
    const http=page.locator(".lib-stats button").filter({hasText:"HTTP"});
    assert.equal(await http.locator("b").innerText(),"1");
    const scoped=queryInventory(apps.graph,{type:"route",appId:await filter.inputValue()});
    assert.equal(scoped.counts.route,1);
    await page.locator(".request-preview .preview-node").first().getByText("GET /store/orders",{exact:true}).waitFor();
    await page.locator(".request-preview .preview-node").first().click();
    await page.locator(".steps button").first().waitFor({state:"attached"});
    assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("route"),scoped.ids[0]);
    await page.goBack();
    await http.waitFor();
    await http.click();
    const list=page.locator(".lib-results");
    assert.equal(await list.locator("button").count(),1);
    await list.getByText("GET /store/orders",{exact:true}).waitFor();
    assert.deepEqual([await list.locator("button").getAttribute("data-id")],scoped.ids);
    await page.goBack();
    await page.reload();
    await page.locator(".lib-overview").getByText("GET /store/orders").waitFor();
    await page.screenshot({path:resolve(out,"applications-1280.png")});
    console.log("R16 empty, unsupported and app-scoped overview");
  } catch(e) {
    await page.screenshot({path:resolve(out,"coverage-error.png")});
    throw e;
  } finally {await page.close();}
}
