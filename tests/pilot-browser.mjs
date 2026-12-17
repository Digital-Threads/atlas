// Accept paths only from the caller. Print aggregate figures, never project labels or source.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { qualityFindings, GraphQuery, buildRequestIndex, requestFlow, buildCatalog, indexCatalog, indexDatabase, removed, indexInfrastructure, operationMode, scheduleActions } from "../dist/index.js";

const browser = await chromium.launch({ executablePath: process.env.ATLAS_CHROMIUM_PATH });
try {
  for (const path of process.argv.slice(2)) {
    const graph = JSON.parse(await readFile(resolve(path, "graph.json"), "utf8"));
    const start = performance.now();
    const index = buildRequestIndex(graph);
    const built = performance.now();
    const routes = index.routes.map(r => requestFlow(index, r.id));
    const query = performance.now();
    const candidates = routes.map((r, i) => ({ i, flow: r })).filter(({ flow }) =>
      flow.steps.some(s => ["read", "write", "external"].includes(s.kind) &&
        index.methods[s.evidence[0].owner]?.code.split("\n")[s.evidence[0].lines[0] - index.methods[s.evidence[0].owner].line]));
    console.log({ files: graph.stats.byNodeType.file, nodes: graph.nodes.length, edges: graph.edges.length,
      routes: routes.length, ambiguous: routes.filter(f => f.status === "ambiguous").length, withEffect: candidates.length,
      indexMs: Math.round(built - start), allRoutesMs: Math.round(query - built) });
    assert.ok(candidates.length);
    const projectMap = graph.workspace && (graph.workspace.discovered !== undefined ||
      !graph.workspace.links.some(l => l.status === "linked"));
    const page = await browser.newPage({locale:"ru-RU", viewport: { width: 1280, height: 720 }, offline: true });
    page.setDefaultTimeout(6000);
    let errors = 0;
    page.on("pageerror", () => errors++);
    page.on("console", e => { if (e.type() === "error") errors++; });
    page.on("request", r => { if (!r.url().startsWith("file:")) errors++; });
    const t = performance.now();
    await page.goto(pathToFileURL(resolve(path, "viewer/flow.html")).href);
    await page.locator(".search").waitFor();
    const loaded = performance.now();
    const times = [];
    if (index.routes.length > 50) {
      await page.locator(".search").click();
      assert.equal(await page.locator(".results button[id]").count(), 50);
      await page.getByRole("button", { name: /Показать ещё/ }).click();
      assert.equal(await page.locator(".results button[id]").count(), Math.min(100, index.routes.length));
      if (index.routes.some(r => !r.app) && index.routes.some(r => r.app)) {
        await page.getByRole("combobox", { name: "Приложение" }).selectOption("?");
        const count = index.routes.filter(r => !r.app).length;
        assert.equal(await page.locator(".results button[id]").count(), Math.min(50, count));
      }
      await page.keyboard.press("Escape");
      await page.locator("dialog").waitFor({ state: "detached" });
    }
    for (const { i, flow } of candidates.slice(0, 5)) {
      const position = flow.steps.findIndex(s => ["read", "write", "external"].includes(s.kind));
      const evidence = flow.steps[position].evidence[0];
      const stamp = performance.now();
      await page.getByRole("button",{name:"Поиск маршрута",exact:true}).click();
      const route = index.routes[i];
      await page.getByRole("searchbox",{name:"Найти маршрут"}).fill(route.label);
      const matches = index.routes.filter(other => other.label === route.label);
      if (matches.length === 1) await page.keyboard.press("Enter");
      else {
        const options = page.locator(".results button");
        assert.ok(await options.count() >= matches.length);
        await options.nth(matches.indexOf(route)).click();
        const selected=new URLSearchParams(new URL(page.url()).hash.slice(1));
        assert.ok(selected.get("route")===route.id, "Wrong application for duplicate route");
        if (index.routes.some(r => r.app?.id !== route.app?.id)) {
          const app = page.locator(".route small");
          assert.ok(await app.getAttribute("title") === (route.app?.file ?? "Приложение неизвестно"));
          const directory = index.workspace?.projects.find(p => p.id === route.project)?.directory;
          const name = route.app?.name ?? "Не определено";
          const nested = directory && (name === route.project || name.startsWith(route.project + " / "));
          assert.ok((await app.innerText()).includes(nested ? directory : name));
        }
      }
      await page.locator(".steps button").nth(position).click();
      await page.locator(".current[data-line='" + evidence.lines[0] + "']").waitFor();
      assert.ok((await page.locator(".file").innerText()).includes(evidence.file));
      times.push(Math.round(performance.now() - stamp));
    }
    await page.evaluate(() => {
      window.catalogReady = new Promise(resolve => {
        document.querySelector(".catalog-trigger").addEventListener("click", () => {
          const start = performance.now();
          const frame = () => {
            if (document.querySelector(".lib-stats")?.getBoundingClientRect().height) {
              requestAnimationFrame(() => resolve(Math.round(performance.now()-start)));
            } else if (performance.now() - start < 10000) requestAnimationFrame(frame);
            else resolve(-1);
          };
          requestAnimationFrame(frame);
        },{once:true});
      });
    });
    await page.getByRole("button",{name:"Обзор системы",exact:true}).click();
    const catalogMs = await page.evaluate(()=>window.catalogReady);
    assert.ok(catalogMs>0);
    if (graph.workspace) {
      const total = graph.workspace.links.length;
      assert.equal(await page.locator(".call-summary").count(), total ? 1 : 0);
      if (total) assert.equal(await page.locator(".call-summary b").innerText(), "Связи сервисов · " + total);
      if (!projectMap) await page.locator(".lib-wire").waitFor();
      if (graph.workspace.packages?.some(p => p.status === "conflict")) {
        await page.getByText(/Конфликт package\.json и lock-файла|Конфликт версий зависимости/).first().waitFor();
      }
    }
    const sample=candidates[0].flow.steps.find(s=>["read","write","external"].includes(s.kind) && index.methods[s.evidence[0].owner]?.code);
    const fullSearch=page.getByRole("searchbox",{name:"Поиск по системе"});
    const begin=performance.now();
    await fullSearch.fill(sample.evidence[0].owner);
    await page.locator(".lib-results button").first().waitFor();
    await fullSearch.press("Enter");
    await page.locator(".lib-detail .lib-code summary").click({timeout:4000});
    await page.locator(".lib-detail .lib-code pre").waitFor();
    assert.ok((await page.locator(".lib-id").textContent())===sample.evidence[0].owner);
    const code=performance.now();
    await page.getByRole("button",{name:"На карте",exact:true}).click();
    await page.locator(".topo-chart .atlas-core").waitFor();
    await page.locator(".topo-chart .react-flow__edge").first().waitFor();
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
    const mapMs=Math.round(performance.now()-code);
    const displayed=await page.locator(".topo-chart .react-flow__node").count();
    assert.ok(displayed<=13 && displayed>=2);
    if(graph.workspace) {
      await page.getByRole("button",{name:"Сервисы",exact:true}).click();
      if (projectMap) {
        const count=page.locator(".project-heading h2 span");
        await count.waitFor();
        assert.equal(Number(await count.innerText()), graph.workspace.projects.length);
      } else {
        await page.locator(".topo-heading select").waitFor();
        assert.equal(await page.locator(".topo-heading option").count(),graph.workspace.projects.length);
      }
    }
    console.log({fullSearchToCodeMs:Math.round(code-begin),mapMs,displayed});
    await page.keyboard.press("Escape");
    await page.locator("dialog").waitFor({state:"detached"});
    const conflict = index.routes.find(r => r.handlers.length > 1);
    if (conflict) {
      await page.keyboard.press("Control+k");
      await page.getByRole("searchbox").fill(conflict.id);
      await page.keyboard.press("Enter");
      await page.locator(".candidate").first().waitFor();
      assert.equal(await page.locator(".candidate").count(), conflict.handlers.length);
      for (const [i, candidate] of conflict.handlers.entries()) {
        await page.locator(".candidate").nth(i).click();
        await page.locator(".steps button").nth(1).waitFor();
        assert.ok((await page.locator(".file").innerText()).includes(candidate.site.file));
        await page.keyboard.press("Escape");
      }
    }
    const paths = new GraphQuery(graph);
    const from = index.routes[candidates[0].i].id;
    const to = sample.target;
    const result = paths.explainPath(from,to,{maxDepth:null});
    assert.equal(result.status,"found");
    const params = new URLSearchParams({tab:"path",from,to,depth:"all"});
    const opening = performance.now();
    await page.goto(pathToFileURL(resolve(path,"viewer/system.html")).href+"#"+params);
    const scene = page.locator(".journey-scene");
    await scene.locator(".react-flow__node.selected").waitFor();
    assert.ok((await page.locator(".journey-panel h2").textContent())===result.nodes.at(-1).label);
    assert.equal(await scene.locator(".react-flow__node").count(),Math.min(40,result.nodes.length));
    const pathMs = Math.round(performance.now()-opening);
    await page.getByRole("button",{name:"Выбрать цель",exact:true}).click();
    const search = page.getByRole("searchbox",{name:"Найти объект"});
    await search.fill(to);
    await search.press("Enter");
    await page.locator(".point-search").waitFor({state:"detached"});
    assert.ok((await page.locator(".journey-panel h2").textContent())===result.nodes.at(-1).label);
    await page.getByRole("button",{name:"Трассировка",exact:true}).click();
    await page.locator(".journey-list .lib-row").first().waitFor();
    const branches = await page.locator(".journey-list h3 small").textContent();
    console.log({pathMs,pathNodes:result.nodes.length,traceLinks:Number(branches)});
    const catalog=indexCatalog(buildCatalog(graph));
    const tables=indexDatabase(catalog);
    assert.equal(tables.size,paths.findTables().length);
    if(tables.size) {
      const last=Array.from(tables.values()).at(-1);
      const connected=Array.from(tables.values()).find(t=>t.links.some(l=>l.kind==="fk"));
      const start=performance.now();
      await page.locator(".lib-tabs").getByRole("button",{name:"Данные",exact:true}).click();
      await page.locator(".db-scene .db-card").first().waitFor();
      const erdMs=Math.round(performance.now()-start);
      assert.equal(await page.locator(".db-lookup span").textContent(),"Таблиц "+tables.size);
      for(const target of [last,connected].filter(Boolean)) {
        await page.locator(".db-lookup").click();
        const field=page.getByLabel("Найти таблицу");
        if(target.item.project) await page.getByLabel("Проект таблицы").selectOption(target.item.project);
        await field.fill(target.item.id);
        await field.press("Enter");
        await page.locator(".db-picker").waitFor({state:"detached"});
        assert.ok((await page.locator(".db-heading h2").textContent())===target.name);
        assert.ok(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("root")===target.item.id);
        if(target===connected) await page.locator(".db-scene .react-flow__edge").first().waitFor();
        await page.locator(".db-panel .switch").getByText("Поля").click();
        assert.ok((await page.locator(".db-panel h3 small").innerText()).endsWith("из "+target.columns.length));
        await page.locator(".db-panel .switch").getByText("Ключи").click();
        await page.locator(".db-panel .switch").getByText("Код").click();
        assert.ok(await page.locator(".db-panel").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      }
      console.log({tables:tables.size,erdMs,checkedLast:!!last,checkedFk:!!connected});
    }
    const migrations=paths.findMigrations();
    const analytics=[...catalog.nodes.values()].filter(n=>n.clickhouse);
    if(tables.size && migrations.length) {
      const open=performance.now();
      await page.getByRole("button",{name:"Миграции",exact:true}).click();
      await page.locator(".data-list [data-id]").first().waitFor();
      const historyMs=Math.round(performance.now()-open);
      const count=async()=>Number((await page.locator(".data-counter strong").innerText()).split(" ")[0]);
      if(graph.workspace) {
        const selector=page.getByLabel("Проект данных");
        const project=new URLSearchParams(new URL(page.url()).hash.slice(1)).get("project");
        if(project) {
          assert.equal(await count(),migrations.filter(m=>m.metadata.projectId===project).length);
          await selector.selectOption("");
        }
      }
      assert.equal(await count(),migrations.length);
      const target=migrations.at(-1);
      const search=page.getByLabel("Поиск · Миграции");
      await search.fill(target.file);
      await search.press("Enter");
      const selected=await page.locator(".data-list [aria-current=true]").getAttribute("data-id");
      assert.ok(selected===target.id);
      const ops=catalog.nodes.get(selected).migration.operations;
      assert.equal(await page.locator(".data-op").count(),ops.filter(o=>o.phase==="up").length);
      await page.locator(".data-phases button").last().click();
      assert.equal(await page.locator(".data-op").count(),ops.filter(o=>o.phase==="down").length);
      await search.clear();
      await page.getByLabel("Отбор миграций").selectOption("removed");
      const destructive=migrations.filter(m=>m.metadata.operations.some(op=>op.phase==="up" && removed(op)));
      assert.equal(await count(),destructive.length);
      if(graph.workspace && destructive.length) {
        const project=destructive[0].metadata.projectId;
        await page.getByLabel("Проект данных").selectOption(project);
        assert.equal(await count(),destructive.filter(m=>m.metadata.projectId===project).length);
        await page.getByLabel("Проект данных").selectOption("");
      }
      await page.getByRole("button",{name:"ClickHouse",exact:true}).click();
      assert.equal(await count(),analytics.length);
      if(analytics.length) {
        const sample=analytics.find(n=>n.clickhouse.ttl) ?? analytics[0];
        const field=page.getByLabel("Поиск · ClickHouse");
        await field.fill(sample.label);
        const match=page.locator(".data-list [data-id]");
        const pos=await match.evaluateAll((els,id)=>els.findIndex(e=>e.dataset.id===id),sample.id);
        assert.ok(pos>=0);
        await match.nth(pos).click();
        assert.ok((await page.locator(".data-detail h2").innerText())===sample.label);
        if(sample.clickhouse.ttl) assert.ok((await page.locator(".ch-view dl").innerText()).includes(sample.clickhouse.ttl));
      }
      console.log({migrations:migrations.length,destructive:destructive.length,clickHouse:analytics.length,historyMs});
    }
    const resources=indexInfrastructure(catalog);
    const jobs=paths.findScheduledJobs();
    if(resources.items.length) {
      const start=performance.now();
      const tab=name=>page.getByRole("button",{name,exact:true});
      await tab("Инфраструктура").click();
      const count=async()=>Number((await page.locator(".ops .data-counter strong").innerText()).split(" ")[0]);
      if(graph.workspace) await page.getByLabel("Проект инфраструктуры").selectOption("");
      const runtime=resources.items.filter(n=>operationMode(n)==="runtime");
      assert.equal(await count(),runtime.length);
      const infraMs=Math.round(performance.now()-start);
      for(const env of resources.environments) {
        await page.getByLabel("Окружение",{exact:true}).selectOption(env);
        assert.equal(await count(),runtime.filter(n=>resources.includes(n,env)).length);
      }
      await page.getByLabel("Окружение",{exact:true}).selectOption("");
      await tab("Расписания").click();
      assert.equal(await count(),jobs.length);
      const actions=resources.items.filter(n=>n.type==="scheduled_job").map(n=>({n,steps:scheduleActions(catalog,n).steps}));
      const target=actions.find(({steps})=>steps.some(s=>s.edge.lines?.length && s.from.type==="method")) ?? actions[0];
      if(target) {
        await page.getByLabel("Поиск по инфраструктуре").fill(target.n.label);
        const buttons=page.locator(".ops .data-list [data-id]");
        const pos=await buttons.evaluateAll((els,id)=>els.findIndex(e=>e.dataset.id===id),target.n.id);
        assert.ok(pos>=0);
        await buttons.nth(pos).click();
        assert.equal(await page.locator(".ops-action").count(),Math.min(12,target.steps.length));
        assert.ok(await page.locator(".ops .data-detail").evaluate(n=>n.scrollWidth<=n.clientWidth+1));
      }
      await tab("Сборка и CI").click();
      const delivery=await count();
      assert.equal(delivery,resources.items.filter(n=>operationMode(n)==="delivery").length);
      await tab("Конфигурация").click();
      const configuration=await count();
      assert.equal(configuration,resources.items.filter(n=>operationMode(n)==="configuration").length);
      if(resources.environments.length>1) {
        await tab("Сравнение").click();
        await page.locator(".ops-compare-body").waitFor();
        await page.getByRole("button",{name:/Только различия/}).click();
        assert.ok(await page.locator(".ops-compare-body").evaluate(n=>n.scrollWidth<=n.clientWidth+1));
      }
      console.log({runtime:runtime.length,schedules:jobs.length,withAction:actions.filter(r=>r.steps.length).length,
        delivery,configuration,environments:resources.environments.length,infraMs});
    }
    const findings=qualityFindings(catalog);
    if(findings.length) {
      const start=performance.now();
      await page.getByRole("button",{name:"Качество",exact:true}).click();
      const counter=page.locator(".quality .data-counter strong");
      await counter.waitFor();
      if(graph.workspace) await page.getByLabel("Проект рисков").selectOption("");
      assert.equal(Number((await counter.innerText()).split(" ")[0]),findings.length);
      assert.equal(findings.length,graph.nodes.filter(n=>n.type==="risk").length);
      const qualityMs=Math.round(performance.now()-start);
      const sample=findings.find(f=>f.risk.line && f.source) ?? findings.find(f=>f.source) ?? findings.find(f=>f.target);
      if(sample) {
        if(graph.workspace) await page.getByLabel("Проект рисков").selectOption(sample.risk.project);
        await page.getByLabel("Правило",{exact:true}).selectOption(sample.rule);
        await page.getByLabel("Поиск по рискам").fill(sample.target.id);
        const matches=page.locator(".quality .data-list [data-id]");
        const pos=await matches.evaluateAll((els,id)=>els.findIndex(e=>e.dataset.id===id),sample.risk.id);
        assert.ok(pos>=0);
        await matches.nth(pos).click();
        assert.ok(await page.locator(".risk-target").getAttribute("data-target")===sample.target.id);
        assert.ok(await page.locator(".quality .data-detail").evaluate(n=>n.scrollWidth<=n.clientWidth+1));
        if(sample.source) {
          await page.locator(".risk-source").click();
          await page.locator(".lib-code .highlight").waitFor();
          assert.ok(await page.locator(".lib-id").textContent() === sample.source.id);
        }
      }
      console.log({risks:findings.length,unresolved:findings.filter(f=>!f.target).length,qualityMs});
    }
    const firstDensity=performance.now();
    await page.goto(pathToFileURL(resolve(path,"viewer/system.html")).href+"#tab=home&mode=density");
    const cells=page.locator(".density-cell");
    await cells.first().waitFor();
    const visible=await cells.evaluateAll(items=>items.map(el=>{
      const r=el.getBoundingClientRect();
      return {id:el.dataset.id,count:el.innerText,reachable:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el};
    }));
    assert.equal(visible.length,Math.min(catalog.nodes.size,250));
    const degrees=new Map();
    for(const e of graph.edges){
      degrees.set(e.from,(degrees.get(e.from)??0)+1);
      if(e.from!==e.to)degrees.set(e.to,(degrees.get(e.to)??0)+1);
    }
    for(const item of visible){
      assert.ok(item.reachable && catalog.nodes.has(item.id));
      const n=degrees.get(item.id)??0;
      assert.ok(item.count===(n>999?"999+":String(n)));
    }
    await cells.last().click();
    const inspector=page.locator(".density-inspector");
    assert.ok(await inspector.getAttribute("data-id")===visible.at(-1).id);
    const densityMs=Math.round(performance.now()-firstDensity);
    await page.setViewportSize({width:390,height:844});
    await page.waitForFunction(()=>document.querySelectorAll(".density-cell").length<=24);
    assert.ok(await inspector.getAttribute("data-id")===visible.at(-1).id);
    assert.ok(await page.locator(".density").evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    console.log({densityMs,verified:visible.length,mobileRetained:true});
    console.log({ readyMs: Math.round(loaded - t), catalogMs, queryToSourceMs: times, checkedCandidates: conflict?.handlers.length, errors });
    assert.equal(errors, 0);
    await page.close();
  }
} finally {
  await browser.close();
}
