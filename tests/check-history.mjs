import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { serveViewer, scanWorkspace } from "../dist/index.js";
import { changes } from "./fixtures/data-history.mjs";
import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { scanSource, writeSources } from "./fixtures/scan-source.mjs";

export async function checkHistory(browser, out) {
  await mkdir(out,{recursive:true});
  const {outputPath} = await scanSource(changes);
  const empty = await scanSource({"src/index.ts":"export const x=1;"});
  const disk = dir=>pathToFileURL(resolve(dir,"viewer/system.html")).href;
  const server = await serveViewer(resolve(outputPath,"viewer"),0,"system.html");
  const host = "http://127.0.0.1:"+server.address().port+"/";
  try {
    for (const width of [1280,390,360,768,1024,1440]) {
      const local = width!==1440 && width!==1024;
      const height = width===360 ? 800 : width===768 ? 1024 : width<=760 ? 844 : 850;
      const page = await browser.newPage({locale:"ru-RU",viewport:{width,height},offline:local,reducedMotion:"reduce"});
      page.setDefaultTimeout(4000);
      const errors = [];
      page.on("pageerror",e=>errors.push(e.message));
      page.on("console",e=>{if (e.type()==="error") errors.push(e.text());});
      page.on("request",r=>{if (!r.url().startsWith("file:") && !r.url().startsWith(host)) errors.push("external request");});
      const button = name=>page.getByRole("button",{name,exact:true});
      const row = name=>page.locator(".data-list button").filter({hasText:name});
      const heading = name=>page.locator(".data-detail h2").getByText(name,{exact:true}).waitFor();
      const capture = async name=>{
        await page.mouse.move(0,0);
        await page.screenshot({path:resolve(out,name+"-"+width+".png")});
        const issues = await page.locator(".data-area,.data-side,.data-list,.data-nav,.data-detail,.data-op,.ch-flow,.data-area button,.data-nav button").evaluateAll(els=>
          els.filter(e=>e.clientWidth && (e.scrollWidth>e.clientWidth+1 || (innerWidth<=800 && e.tagName==="BUTTON" &&
            (e.offsetWidth<44 || e.offsetHeight<44)))).map(e=>[e.className,e.clientWidth,e.scrollWidth,e.offsetHeight]));
        assert.deepEqual(issues,[]);
      };
      try {
        await page.goto((local?disk(outputPath):host)+"#tab=data");
        await button("Миграции").click();
        await row("002_checkout").waitFor();
        await capture("migration-list");
        await button("Изменить порядок файлов").click();
        assert.match(await page.locator(".data-list button").first().innerText(),/003_status/);
        await button("Изменить порядок файлов").click();
        await page.getByLabel("Поиск · Миграции").fill("legacy_code");
        assert.equal(await page.locator(".data-list button").count(),2);
        await page.getByLabel("Отбор миграций").selectOption("removed");
        assert.equal(await page.locator(".data-list button").count(),1);
        await row("002_checkout").click();
        await heading("002_checkout.sql");
        assert.deepEqual(await page.locator(".data-op strong").allTextContents(),["channel","by_channel","legacy_code","shop.order_drafts"]);
        assert.equal(await page.locator(".is-removal").count(),2);
        await capture("migration");
        await button("Откат · 3").click();
        await page.reload();
        await heading("002_checkout.sql");
        assert.deepEqual(await page.locator(".data-op strong").allTextContents(),["by_channel","channel","legacy_code"]);
        await capture("rollback");
        await page.locator(".data-op").last().getByRole("button").click();
        await page.locator(".db-heading").getByText("orders",{exact:true}).waitFor();
        await button("История таблицы").click();
        await page.locator(".data-counter").getByText("3 из 3").waitFor();
        await row("003_status").click();
        await button("Откат · 0").click();
        await page.getByText("Раздел отката пуст.").waitFor();
        await page.goBack();
        await button("Применение · 1").waitFor();
        if (width<=800) await button("К списку").click();
        await button("Снять фильтр таблицы").click();
        await page.getByLabel("Поиск · Миграции").fill("zz404");
        await button("Сбросить фильтры").click();
        await button("ClickHouse").click();
        await page.getByLabel("Вид объекта").selectOption("materialized_view");
        await row("metrics.sales_by_day").click();
        await heading("metrics.sales_by_day");
        await page.getByText("day + INTERVAL 2 YEAR").waitFor();
        await capture("clickhouse");
        await button("metrics.events").click();
        await heading("metrics.events");
        await page.getByText("created_at + INTERVAL 90 DAY").waitFor();
        await capture("ch-table");
        await button("На схеме").click();
        await page.locator(".db-heading").getByText("events",{exact:true}).waitFor();
        await button("Параметры ClickHouse").click();
        await heading("metrics.events");
        await page.locator(".ch-view .lib-row").filter({hasText:"metrics.by_shop"}).click();
        await page.getByText("Собственное хранение").waitFor();
        if (width<=800) await button("К списку").click();
        await row("metrics.imports").click();
        await page.getByText("archive.totals",{exact:false}).first().waitFor();
        assert.equal(await page.locator(".ch-flow button").count(),0);
        if (width===390) {
          await page.setViewportSize({width:844,height:390});
          await capture("ch-landscape");
        }
        await page.goto(disk(empty.outputPath)+"#tab=data&mode=migrations");
        await page.getByText("В снимке нет миграций.").waitFor();
        await button("ClickHouse").click();
        await page.getByText("В снимке нет объектов ClickHouse.").waitFor();
        assert.deepEqual(errors,[]);
        console.log("Migration history and ClickHouse",width,local?"file":"HTTP","OK");
      } catch (error) {
        console.error(errors);
        await page.screenshot({path:resolve(out,"history-error-"+width+".png")});
        throw error;
      } finally { await page.close(); }
    }
    await checkWorkspace(browser);
  } finally { server.close(); }
}

async function checkWorkspace(browser) {
  const dir=await mkdtemp(resolve(tmpdir(),"atlas-history-"));
  const workspace=resolve(dir,"atlas.workspace.yaml");
  const projects=["east","west","empty"].map(id=>({id,path:"./"+id}));
  for(const {id} of projects) await writeSources(resolve(dir,id),id==="empty" ? {"src/index.ts":"export const value=1;"} : changes);
  await writeFile(workspace,JSON.stringify({version:1,id:"sales",environment:"local",projects}));
  const {outputPath}=await scanWorkspace({workspace});
  const page=await browser.newPage({locale:"ru-RU",offline:true,viewport:{width:390,height:844}});
  page.setDefaultTimeout(4000);
  try {
    await page.goto(pathToFileURL(resolve(outputPath,"viewer/system.html")).href+"#tab=data&mode=migrations&project=empty");
    const project=page.getByLabel("Проект данных");
    await page.getByText("0 из 6").waitFor();
    assert.equal(await project.inputValue(),"empty");
    await project.selectOption("west");
    await page.getByText("3 из 6").waitFor();
    await page.locator(".data-list button").filter({hasText:"002_checkout"}).click();
    await page.locator(".data-op").first().getByRole("button").click();
    await page.locator(".db-heading h2").waitFor();
    assert.equal(new URL(page.url()).hash.includes("west%3A%3Atable%3Ashop.orders"),true);
    await page.goBack();
    await page.locator(".data-op").first().waitFor();
    await page.getByRole("button",{name:"ClickHouse",exact:true}).click();
    await page.locator(".data-list button").filter({hasText:"metrics.sales_by_day"}).click();
    await page.getByRole("button",{name:"metrics.daily_sales",exact:true}).click();
    await page.locator(".data-detail h2").getByText("metrics.daily_sales").waitFor();
    assert.ok(new URL(page.url()).hash.includes("west%3A%3Atable%3Ametrics.daily_sales"));
    await page.getByRole("button",{name:"В каталоге",exact:true}).click();
    await page.getByRole("button",{name:"Параметры ClickHouse",exact:true}).click();
    await page.locator(".data-detail h2").getByText("metrics.daily_sales").waitFor();
    console.log("Namesakes in two projects and an empty member checked");
  } finally {await page.close();}
}

if (import.meta.url===pathToFileURL(process.argv[1]).href) {
  const browser = await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});
  try { await checkHistory(browser,resolve("outputs/browser")); } finally { await browser.close(); }
}
