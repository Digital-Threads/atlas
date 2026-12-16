import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { writeSources } from "./fixtures/scan-source.mjs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildRequestIndex, requestFlow, discoverProjects, scanWorkspace } from "../dist/index.js";
import { messaging } from "./fixtures/channels.mjs";

export async function checkProjectMap(browser) {
  const {dir,manifest,workspace}=await messaging();
  await writeSources(resolve(dir,"reports"),{"src/main.ts":`import {Resolver, Query} from "@nestjs/graphql";
@Resolver()
export class ReportResolver {
  @Query() report() {
    if (ready) return this.find();
    return this.empty();
  }
  find() { return 1; }
  empty() { return 0; }
}`});
  const projects=await discoverProjects(dir);
  const {outputPath,graph}=await scanWorkspace({directory:dir,projects,discovered:projects.length});
  assert.ok(projects.length>4);
  assert.ok(!graph.workspace.links.some(l=>l.status==="linked"));
  const index=buildRequestIndex(graph);
  const report=index.routes.find(r=>r.project==="reports");
  assert.equal(report.type,"graphql_operation");
  const base=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
  for(const width of [1280,390]) {
    const page=await browser.newPage({locale:"ru-RU",viewport:{width,height:820},offline:true,reducedMotion:"reduce"});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if(!r.url().startsWith("file:"))errors.push("network");});
    const board=page.locator(".project-map");
    try {
      await page.goto(base);
      const sample=page.locator(".dashboard .request-preview");
      await sample.getByRole("button",{name:"Следующий пример"}).click();
      const saved=new URLSearchParams(new URL(page.url()).hash.slice(1));
      assert.ok(saved.get("sample"));
      assert.equal(saved.has("route"),false);
      await sample.locator(".preview-node").nth(1).click();
      await page.locator(".steps button").first().waitFor({state:"attached"});
      const focus=new URLSearchParams(new URL(page.url()).hash.slice(1));
      assert.equal(focus.get("route"),saved.get("sample"));
      assert.equal(focus.get("step"),"1");
      await page.goBack();
      await sample.waitFor();
      assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("sample"),saved.get("sample"));
      await page.locator(".dashboard-start button").filter({hasText:"Карта проектов"}).click();
      await board.locator(".project-tile").first().waitFor();
      assert.equal(await board.locator(".project-tile").count(),projects.length);
      await board.getByRole("button",{name:/Разобрать вызовы/}).click();
      const calls=page.locator(".call-list");
      await calls.getByRole("heading",{name:/Все проекты/}).waitFor();
      const count=graph.workspace.links.length;
      assert.equal(await calls.getByRole("status").innerText(),"Найдено · "+count+" из "+count);
      await calls.getByRole("searchbox").fill("not-an-operation");
      await calls.getByText("Сбросить фильтры").click();
      await calls.locator(".lib-row").first().click();
      await page.goBack();
      await calls.getByRole("button",{name:"Карта проектов"}).click();
      await board.locator(".topic-name").filter({hasText:"page.created"}).waitFor();
      await board.locator(".topic-end button").first().click();
      await page.locator(".lib-detail").waitFor();
      await page.goBack();
      await board.getByRole("searchbox",{name:"Найти проект"}).fill("cms");
      assert.equal(await board.locator(".project-tile").count(),1);
      await board.locator(".project-tile").click();
      await board.locator("aside h2").getByText("cms",{exact:true}).waitFor();
      await page.reload();
      await board.locator(".project-focus .request-preview").waitFor();
      assert.equal(await board.getByRole("searchbox",{name:"Найти проект",includeHidden:true}).inputValue(),"cms");
      const links=graph.workspace.links.filter(l=>l.source==="cms"||l.destination==="cms");
      assert.equal(await board.locator("aside .project-links .lib-row").count(),Math.min(links.length,5));
      await board.locator(".project-focus .preview-node").first().click();
      await page.locator(".steps button").first().waitFor({state:"attached"});
      await page.goBack();
      await board.locator("aside h2").getByText("cms",{exact:true}).waitFor();
      if(width===390)await board.locator(".project-back").click();
      assert.equal(await board.locator(".project-tile").count(),1);
      await board.locator(".project-tile").click();
      await board.locator("aside .lib-row").filter({hasText:"HTTP"}).first().click();
      await page.getByRole("searchbox",{name:"Поиск в API и событиях"}).fill("GET /pages");
      await page.locator(".lib-results button").first().click();
      await page.getByRole("button",{name:"Разобрать запрос",exact:true}).click();
      await page.locator(".steps button").first().waitFor({state:"attached"});
      await page.goto(base+"#tab=map&mode=projects&project=missing");
      await board.getByText("Этого проекта нет в отчёте.").waitFor();
      assert.equal(await board.locator("aside .lib-row").count(),0);
      await board.getByRole("button",{name:"Сбросить выбор"}).click();
      await board.getByRole("searchbox",{name:"Найти проект"}).fill("nonexistent");
      await board.getByRole("button",{name:"Сбросить поиск"}).click();
      assert.equal(await board.locator(".project-tile").count(),projects.length);
      await page.goto(base+"#tab=home");
      const graphql=page.locator(".lib-overview .lib-row").filter({hasText:"reports"});
      await graphql.getByText("GraphQL · 1",{exact:true}).waitFor();
      await graphql.click();
      await page.locator(".lib-results button").getByText("Query report",{exact:true}).waitFor();
      await page.goto(base+"#tab=home&project=reports&sample="+encodeURIComponent(saved.get("sample")));
      await sample.locator(".preview-node").nth(2).click();
      const selected=new URLSearchParams(new URL(page.url()).hash.slice(1));
      assert.equal(selected.get("route"),report.id);
      const flow=requestFlow(index,report.id);
      assert.equal(flow.steps[Number(selected.get("step"))].parent,1);
      const scope=page.locator(".analysis-scope");
      await scope.locator("summary").click();
      await scope.locator("button").first().click();
      const gap=new URLSearchParams(new URL(page.url()).hash.slice(1));
      assert.equal(gap.get("edge"),"1");
      assert.equal(flow.steps[Number(gap.get("step"))].order,"unknown");
      const line=flow.steps[Number(gap.get("step"))].evidence[0].lines[0];
      await page.locator('.source .line.current[data-line="'+line+'"]').waitFor();
      assert.equal(await scope.getAttribute("open"),null);
      await page.goto(base+"#tab=map&mode=projects&project=events");
      await board.locator(".project-other").waitFor();
      assert.equal(await board.locator(".preview-node").count(),0);
      assert.deepEqual(errors,[]);
      console.log("Discovery, project map, topic evidence, scoped search and request",width);
    } finally {await page.close();}
  }

  // Simulate partial snapshots. Never pick another project's route to fill
  // a preview when this project's only handler is missing or ambiguous.
  const fallback=await browser.newPage({locale:"ru-RU",offline:true});
  fallback.setDefaultTimeout(5000);
  try {
    const [handler]=report.handlers;
    const other=index.routes.find(r=>r.project!=="reports" && r.handlers.length===1).handlers[0];
    for (const handlers of [[],[handler,other]]) {
      const routes=index.routes.map(r=>r.id===report.id ? {...r,handlers} : r);
      await writeFile(resolve(outputPath,"viewer/flow-data.js"),"window.__ATLAS_FLOW__="+JSON.stringify({...index,routes})+";\n");
      await fallback.goto("about:blank");
      await fallback.goto(base+"#tab=home&project=reports");
      await fallback.locator(".preview-empty").waitFor();
      assert.equal(await fallback.locator(".preview-node").count(),0);
      await fallback.getByRole("button",{name:"К запросам",exact:true}).click();
      await fallback.locator(".lib-results button").getByText("Query report",{exact:true}).waitFor();
    }
  } finally {await fallback.close();}

  // Keep one known subscriber, one name match, one unbound HTTP client and
  // an external subscription whose name happens to equal a local project.
  manifest.channels[0].subscribers=manifest.channels[0].subscribers.slice(0,1);
  manifest.channels[1].subscribers.find(s=>s.external==="analytics").external="archive";
  manifest.bindings=manifest.bindings.filter(b=>b.from!=="cms/main");
  await writeFile(workspace,JSON.stringify(manifest));
  const mixed=await scanWorkspace({workspace});
  const home=pathToFileURL(resolve(mixed.outputPath,"viewer/index.html")).href;
  const page=await browser.newPage({locale:"ru-RU",offline:true,reducedMotion:"reduce"});
  page.setDefaultTimeout(6000);
  try {
    await page.goto(home+"#tab=map&mode=projects");
    const board=page.locator(".project-map");
    await board.locator(".project-overview").getByText(/Связей с найденным обработчиком/).waitFor();
    await board.locator(".topic-end").getByText("AuditConsumer.log",{exact:true}).waitFor();
    assert.equal(await board.locator(".topic-end").getByText("MailConsumer.send",{exact:true}).count(),0);
    for(const p of mixed.graph.workspace.projects) {
      await board.locator(".project-tile").getByText(p.id,{exact:true}).click();
      const links=mixed.graph.workspace.links.filter(l=>l.source===p.id || (l.destination===p.id && l.status!=="external"));
      const panel=board.locator("aside .project-links");
      assert.equal(await panel.locator(".lib-row").count(),Math.min(links.length,5));
      assert.equal(await board.locator(".topic-name").count(),["cms","events"].includes(p.id)?1:0);
      if(p.id==="cms") {
        const text=await panel.textContent();
        assert.match(text,/Внешние/);
        assert.match(text,/Требуют проверки/);
        await board.locator(".topic-end button").first().click();
        await page.locator(".lib-detail").waitFor();
        await page.goBack();
        await board.locator("aside h2").getByText("cms",{exact:true}).waitFor();
      }
    }
    console.log("Mixed workspace isolates known, external, unbound and name-only matches");
    manifest.channels[0].subscribers[0].cluster="other-cluster";
    await writeFile(workspace,JSON.stringify(manifest));
    const conflict=await scanWorkspace({workspace});
    const mail=conflict.graph.workspace.links.find(l=>l.channel?.group==="mail");
    assert.equal(mail.handler,undefined);
    for(const width of [390,1280]) {
      await page.setViewportSize({width,height:820});
      await page.goto("about:blank");
      await page.goto(home+"#"+new URLSearchParams({tab:"map",mode:"links",project:"cms",pick:mail.id}));
      const message=page.locator(".channel-mismatch");
      await message.getByText("Кластер · расхождение",{exact:true}).waitFor();
      assert.deepEqual(await message.locator("code").allTextContents(),["dev","other-cluster"]);
      assert.equal(await message.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      assert.equal(await page.locator(".lib-facts button").filter({hasText:"events/src/main.ts"}).count(),0);
    }
  } finally {await page.close();}
}
