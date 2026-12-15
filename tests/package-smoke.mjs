import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { delimiter, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "playwright";
import { messaging } from "./fixtures/channels.mjs";

if (!process.argv[2]) throw new Error("Pass the installation prefix of the Atlas package");
const prefix = resolve(process.argv[2]);
const entry = resolve(prefix,"node_modules/@dthreads/atlas/dist/cli/index.js");
const assets=await readdir(resolve(prefix,"node_modules/@dthreads/atlas/assets/viewer"));
assert.deepEqual(assets.sort(),["flow.html","theme.css","theme.local.css"]);
const {workspace,dir} = await messaging();
const options = ["--workspace",workspace];
const run = (...args)=>execFileSync(process.execPath,[entry,...args],{cwd:prefix,encoding:"utf8"});
const installed=JSON.parse(await readFile(resolve(prefix,"node_modules/@dthreads/atlas/package.json"),"utf8"));
assert.equal(run("--version").trim(),installed.version);
run("scan",...options);
const graph = JSON.parse(execFileSync(process.execPath,["--input-type=module","-e",
  'import {loadGraph} from "@dthreads/atlas";console.log(JSON.stringify(await loadGraph(process.argv[1],".atlas/workspaces/shop")));',dir
],{cwd:prefix,encoding:"utf8",maxBuffer:4*1024*1024}));
assert.equal(graph.workspace.links.length,7);
const output = resolve(dir,".atlas/workspaces/shop");
if (process.platform==="linux") {
  // Capture the target without starting a real OS browser in CI.
  const capture=resolve(dir,"opened.txt");
  await writeFile(resolve(dir,"xdg-open"),'#!/bin/sh\nprintf "%s" "$1" > "$ATLAS_OPEN_TEST"\n',{mode:0o755});
  execFileSync(process.execPath,[entry,"open",...options],{cwd:prefix,
    env:{...process.env,PATH:dir+delimiter+process.env.PATH,ATLAS_OPEN_TEST:capture}});
  for(let i=0;i<80 && !(await readFile(capture,"utf8").catch(()=>""));i++)await delay(25);
  assert.equal(await readFile(capture,"utf8"),resolve(output,"viewer/system.html"));
}
const notices = await readFile(resolve(output,"viewer/THIRD-PARTY.txt"),"utf8");
for (const pkg of ["@xyflow/react","react-dom","zustand","d3-zoom"]) assert.ok(notices.includes(pkg + "@"),pkg);
const rpc = graph.workspace.links.find(l=>l.protocol==="grpc");
const id = rpc.handler;
assert.equal(id,"catalog::method:PageController.list");
await writeFile(resolve(output,"runtime.jsonl"),JSON.stringify({
  from:rpc.caller,to:id,type:"calls",workspaceRevision:graph.workspace.revision,count:3,
}));
assert.match(run("merge-runtime",...options),/3 observations/);
const result = JSON.parse(run("impact",...options,"--id",id));
const client = new Client({name:"atlas-installed",version:"1"});
await client.connect(new StdioClientTransport({command:process.execPath,args:[entry,"mcp",...options],stderr:"pipe"}));
try {
  const inventory=JSON.parse(run("report",...options,"--json","--type","route","--project","gateway"));
  const summary=await client.callTool({name:"atlas_project_summary",arguments:{type:"route",project:"gateway"}});
  assert.deepEqual(summary.structuredContent.inventory,inventory);
  assert.equal(inventory.revision,graph.workspace.revision);
  assert.ok(inventory.ids.includes("gateway::route:GET:/pages"));
  const mcp=await client.callTool({name:"atlas_get_impact",arguments:{id}});
  assert.deepEqual(mcp.structuredContent,result);
  assert.ok(result.paths.some(p=>p.source.id==="gateway::route:GET:/pages"));
  const path=await client.callTool({name:"atlas_find_path",arguments:{from:id,to:rpc.caller,direction:"incoming"}});
  assert.equal(path.structuredContent.status,"found");
  assert.deepEqual(path.structuredContent.reversed,[true]);
} finally { await client.close(); }

// Simulate a stale viewer with a private customization. A warm scan must
// repair missing build assets and retain the user's files and observations.
const theme=resolve(output,"viewer/theme.local.css");
await writeFile(theme,"/* user theme */");
await writeFile(resolve(output,"viewer/flow.css"),"");
run("scan",...options);
assert.equal(await readFile(theme,"utf8"),"/* user theme */");
assert.ok((await readFile(resolve(output,"viewer/flow.css"),"utf8")).length>0);
const browser = await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});
try {
  const page = await browser.newPage({locale:"ru-RU",offline:true,viewport:{width:390,height:844}});
  page.setDefaultTimeout(5000);
  for (const entry of ["index.html","flow.html","system.html"]) {
    const url=pathToFileURL(resolve(output,"viewer",entry)).href;
    await page.goto(url+(entry==="flow.html"?"#route=missing":""));
    await page.locator(".dashboard .lib-stats").waitFor();
    assert.equal(await page.locator(".steps,dialog[open]").count(),0);
  }
  await page.getByRole("button",{name:"Открыть путь · GET /pages"}).click();
  await page.getByText("Наблюдений связи при выполнении · 3").waitFor();
  await page.locator(".line.current[data-line='6']").waitFor();
  console.log("Installed CLI, public import, runtime, MCP, impact and offline browser passed");
  if (process.argv[3]) {
    const demo = resolve(process.argv[3]);
    const errors = [];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if (!r.url().startsWith("file:")) errors.push("Unexpected external request");});
    await page.goto(pathToFileURL(resolve(demo,"index.html")).href);
    await page.locator(".topo-chart .atlas-core").getByText("gateway").waitFor();
    await page.getByLabel("Сервис в центре").selectOption("cms");
    await page.locator(".topo-list .lib-row").filter({hasText:"mail"}).click();
    await page.getByRole("button",{name:"Раскрыть · 3"}).click();
    await page.locator(".topo-chart .react-flow__node.selected").getByText("mail").waitFor();
    await page.goto("about:blank");
    await page.goto(pathToFileURL(resolve(demo,"system/system.html")).href);
    await page.locator(".lib-facts").getByText("gateway/src/main.ts · L7").click();
    await page.locator(".lib-code .highlight").filter({hasText:"rpc.list("}).waitFor();
    await page.getByRole("button",{name:"К списку"}).click();
    await page.getByRole("button",{name:"Открыть путь · GET /pages"}).click();
    await page.locator(".line.current[data-line='6']").waitFor();
    await page.goto(pathToFileURL(resolve(demo,"project/flow.html")).href);
    await page.locator(".search").click();
    await page.getByRole("searchbox",{name:"Найти маршрут"}).fill("POST /api/users");
    await page.keyboard.press("Enter");
    await page.locator(".steps button").last().click();
    await page.locator(".line.current[data-line='12']").waitFor();
    await page.goto(pathToFileURL(resolve(demo,"Path.html")).href);
    await page.locator(".journey-scene .react-flow__node.selected").getByText("User",{exact:true}).waitFor();
    await page.getByRole("button",{name:"Трассировка",exact:true}).click();
    await page.locator(".trace-summary").click();
    await page.locator(".journey-list button").filter({hasText:"api.example.com"}).click();
    await page.locator(".journey-proof").getByText("src/users.service.ts · L10").click();
    await page.locator(".lib-code .highlight").filter({hasText:"api.example.com"}).waitFor();
    await page.goto(pathToFileURL(resolve(demo,"branches/flow.html")).href);
    await page.locator(".search").click();
    await page.getByRole("searchbox",{name:"Найти маршрут"}).fill("GET /work/submit");
    await page.keyboard.press("Enter");
    await page.locator(".steps button").nth(3).click();
    await page.locator(".branch-note").filter({hasText:"L13"}).waitFor();
    await page.locator(".line.current[data-line='14']").waitFor();
    await page.goto(pathToFileURL(resolve(demo,"ERD.html")).href);
    await page.locator(".db-scene .react-flow__edge").waitFor();
    await page.locator(".db-lookup").click();
    const search=page.getByLabel("Найти таблицу");
    await search.fill("bulk.t179");
    await search.press("Enter");
    await page.locator(".db-heading h2").getByText("t179").waitFor();
    await page.goto(pathToFileURL(resolve(demo,"project/system.html")).href+"#tab=data&root=table%3AUser&section=code");
    await page.locator(".db-panel").getByText("src/users.service.ts · L12").click();
    await page.locator(".lib-code .highlight").filter({hasText:"prisma.user.create"}).waitFor();
    await page.goto(pathToFileURL(resolve(demo,"Migrations.html")).href);
    await page.locator(".data-detail h2").getByText("002_checkout.sql").waitFor();
    assert.equal(await page.locator(".is-removal").count(),2);
    await page.getByRole("button",{name:"Откат · 3"}).click();
    await page.locator(".data-op strong").getByText("by_channel").waitFor();
    await page.goto(pathToFileURL(resolve(demo,"ClickHouse.html")).href);
    await page.getByText("day + INTERVAL 2 YEAR").waitFor();
    await page.getByRole("button",{name:"metrics.events",exact:true}).click();
    await page.getByText("created_at + INTERVAL 90 DAY").waitFor();
    await page.goto(pathToFileURL(resolve(demo,"Infrastructure.html")).href);
    await page.locator(".ops-path button").last().click();
    await page.locator(".ops-facts").getByText(/readinessProbe/).waitFor();
    await page.goto(pathToFileURL(resolve(demo,"Schedules.html")).href);
    await page.getByText("По будням в 09:15 и 18:15").waitFor();
    await page.getByRole("button",{name:"Открыть строку 8 в StockService.refresh"}).click();
    await page.locator(".lib-code .highlight").filter({hasText:"loadStock"}).waitFor();
    await page.goto(pathToFileURL(resolve(demo,"Compare.html")).href);
    await page.locator(".ops-compare-row").filter({hasText:"Реплик 1"}).getByText(/Реплик 3/).waitFor();
    await page.goto(pathToFileURL(resolve(demo,"CI.html")).href);
    await page.locator(".ops-links .lib-row").filter({hasText:"deploy-staging"}).click();
    await page.locator(".data-title h2").getByText("deploy-staging").waitFor();
    await page.goto(pathToFileURL(resolve(demo,"Config.html")).href);
    await page.locator(".ops-keys").getByText("PUBLIC_APP_URL").waitFor();
    await page.goto(pathToFileURL(resolve(demo,"Quality.html")).href);
    await page.locator(".risk-source").click();
    await page.locator(".lib-code .highlight").filter({hasText:"prisma.order.create"}).waitFor();
    await page.goto(pathToFileURL(resolve(demo,"Files.html")).href);
    await page.locator(".file-info .lib-row").filter({hasText:"UsersController.create"}).click();
    await page.locator(".lib-code .highlight").filter({hasText:"this.usersService.create"}).waitFor();
    await page.goto(pathToFileURL(resolve(demo,"Choice.html")).href);
    await page.locator(".branch-choices").click();
    await page.locator(".branch-dialog").getByText("WorkerService.refresh").click();
    await page.locator(".line.current[data-line='18']").waitFor();
    await page.goto(pathToFileURL(resolve(demo,"Overview.html")).href);
    await page.locator(".lib-wire").waitFor();
    if ((await readdir(demo)).includes("Outbox.html")) {
      await page.goto(pathToFileURL(resolve(demo,"Outbox.html")).href);
      await page.locator(".lib-candidates button").filter({hasText:"mail · events"}).click();
      await page.locator(".lib-facts").getByText(/Группа mail · Реплик 2/).waitFor();
      await page.goto(pathToFileURL(resolve(demo,"RPC.html")).href);
      await page.locator(".lib-facts").getByText("Сигнатуры RPC совпадают").waitFor();
      await page.goto(pathToFileURL(resolve(demo,"GraphQL.html")).href);
      await page.locator(".lib-facts").getByRole("button",{name:"Открыть путь · GET /shop",exact:true}).click();
      await page.locator(".line.current[data-line='5']").filter({hasText:"find()"}).waitFor();
      await page.goto(pathToFileURL(resolve(demo,"GraphQL-Choice.html")).href);
      const candidates=page.locator(".lib-facts").getByRole("button",{name:/Кандидат/});
      await candidates.nth(1).waitFor();
      assert.equal(await candidates.count(),2);
      await candidates.filter({hasText:"OtherResolver"}).click();
      await page.locator(".lib-code .highlight").filter({hasText:"detail()"}).waitFor();
      await page.goto(pathToFileURL(resolve(demo,"RPC-Changed.html")).href);
      await page.locator(".lib-facts").getByText("Операция есть только у клиента").waitFor();
      assert.ok(await page.locator(".lib-wire button").last().isDisabled());
      console.log("Outbox subscribers, RPC versions, absent RPC and GraphQL source and choice checked offline");
    }
    if ((await readdir(demo)).includes("Impact.html")) {
      await page.goto(pathToFileURL(resolve(demo,"Impact.html")).href);
      await page.getByRole("button",{name:/Читают поле/}).click();
      await page.locator(".ia-reason button:visible").first().click();
      await page.locator(".lib-code .highlight").filter({hasText:"return page.title;"}).waitFor();
      await page.goBack();
      await page.getByRole("button",{name:/Проверки ·/}).click();
      await page.getByText(/Вызов · CardsController.summary/).waitFor();
      await page.goto(pathToFileURL(resolve(demo,"Impact-Topic.html")).href);
      await page.getByText("Группа mail · Реплик 2 · dev").waitFor();
      await page.goto(pathToFileURL(resolve(demo,"Impact-Queue.html")).href);
      await page.locator(".ia-proof").filter({hasText:"POST /jobs/now"}).waitFor();
      assert.equal(await page.locator(".ia-proof").filter({hasText:"POST /jobs/archive"}).count(),0);
      await page.goto(pathToFileURL(resolve(demo,"Impact-Column.html")).href);
      await page.getByText(/Какие из них затрагивают колонку/).waitFor();
      console.log("Field evidence, tests, subscribers, queue filtering and unknown column verified");
    }
    assert.deepEqual(errors,[]);
    console.log("Unpacked demo folders, risk source, file callers and branch choice checked offline");
  }
} finally { await browser.close(); }
