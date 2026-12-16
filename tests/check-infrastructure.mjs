import { tmpdir } from "node:os";
import { writeSources } from "./fixtures/scan-source.mjs";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { scanProject, scanWorkspace, serveViewer } from "../dist/index.js";
import { infrastructureDemo } from "./fixtures/infrastructure.mjs";

export async function checkInfrastructure(browser,out) {
  await mkdir(out,{recursive:true});
  const {outputPath}=await scanProject({projectPath:await infrastructureDemo()});
  const viewer=resolve(outputPath,"viewer");
  const server=await serveViewer(viewer,0,"system.html");
  const host="http://127.0.0.1:"+server.address().port+"/";
  try {
    for(const width of [1280,390,360,768,1024,1440]) {
      const local=width!==1024 && width!==1440;
      const page=await browser.newPage({locale:"ru-RU",viewport:{width,height:width===360?800:width===768?1024:width>800?820:844},
        offline:local,reducedMotion:"reduce"});
      page.setDefaultTimeout(4500);
      const errors=[];
      page.on("request",r=>{if(!r.url().startsWith("file:") && !r.url().startsWith(host)) errors.push("Unexpected network");});
      page.on("pageerror",e=>errors.push(e.message));
      page.on("console",e=>{if(e.type()==="error") errors.push(e.text());});
      const button=name=>page.getByRole("button",{name,exact:true});
      const pick=async id=>page.locator('.data-list [data-id="'+id+'"]').click();
      const environment=page.getByLabel("Окружение",{exact:true});
      const mode=async (id,label)=>{
        if(width<=1010) await page.getByLabel("Вид инфраструктуры",{exact:true}).selectOption(id);
        else await button(label).click();
      };
      const snap=async name=>{
        await page.mouse.move(0,0);
        await page.screenshot({path:resolve(out,name+"-"+width+".png")});
        const broken=await page.locator(".ops-tools,.ops,.ops-compare,.ops-compare-row,.ops-compare-tools,.ops-compare-body,.ops-path,.ops .data-detail,.ops .data-side,.ops button,.ops-tools button,.ops-compare button,.ops .data-list,.lib").evaluateAll(nodes=>nodes.filter(n=>n.clientWidth>0 && (n.scrollWidth>n.clientWidth+1 || (innerWidth<=800 && n.tagName==="BUTTON" && (n.offsetWidth<44 || n.offsetHeight<44))))
          .map(n=>[n.className,n.scrollWidth,n.clientWidth,n.offsetHeight]));
        assert.deepEqual(broken,[]);
        assert.doesNotMatch(await page.locator(".lib").innerText(),/must-never-be-stored|example-secret|postgresql:\/\//);
      };
      try {
        await page.goto((local?pathToFileURL(resolve(viewer,"system.html")).href:host)+"#tab=infra");
        await environment.selectOption("production");
        await pick("ingress:atlas-api:production");
        const route=page.locator(".ops-path");
        await route.waitFor();
        assert.deepEqual(await route.locator("strong").allTextContents(),["atlas-api","atlas-api","atlas-api","api"]);
        await snap("infra-route");
        await route.locator("button").nth(2).click();
        await page.locator(".ops-facts dd").getByText("3",{exact:true}).waitFor();
        await page.getByText("Шаг 3 из 4").waitFor();
        await page.locator(".ops-source").click();
        await page.locator(".context-card .context-origin").getByText("Инфраструктура").waitFor();
        await snap("infra-file");
        await page.reload();
        await button("К ресурсу").click();
        await page.getByText("Шаг 3 из 4").waitFor();
        assert.equal(await environment.inputValue(),"production");
        await route.locator("button").nth(2).filter({hasText:"Deployment"}).waitFor();
        await route.locator("button").last().click();
        await page.locator(".ops-facts").getByText(/readinessProbe/).waitFor();
        await snap("infra-container");
        await page.locator(".ops-links button").filter({hasText:"atlas-api-secrets"}).click();
        await page.locator(".ops-keys").getByText("JWT_SECRET").waitFor();
        await snap("infra-secret");
        await button("К ресурсу").click();
        await page.locator(".ops-facts").getByText(/readinessProbe/).waitFor();
        await environment.selectOption("preview");
        await page.getByText("В этом окружении нет объектов раздела.").waitFor();
        assert.equal(await page.locator(".data-list [data-id]").count(),0);
        await snap("infra-empty");
        await mode("compare","Сравнение");
        const left=page.getByLabel("Первое окружение"),right=page.getByLabel("Второе окружение");
        assert.equal(await left.inputValue(),"preview");
        assert.ok(await page.locator(".ops-compare-row").count()>0);
        assert.equal(await page.locator(".ops-compare-row .ops-absent").count(),await page.locator(".ops-compare-row").count());
        await left.selectOption("staging");
        await right.selectOption("production");
        await page.getByLabel("Поиск в сравнении").fill("atlas-api");
        await page.getByRole("button",{name:/Только различия/}).click();
        const row=page.locator(".ops-compare-row").filter({hasText:"Реплик 1"});
        await row.getByText(/Реплик 3/).waitFor();
        await snap("infra-compare");
        await button("Поменять окружения").click();
        assert.equal(await left.inputValue(),"production");
        await row.locator("button").first().click();
        await page.locator(".ops-facts dd").getByText("3",{exact:true}).waitFor();
        await button("К сравнению").click();
        assert.equal(await page.getByLabel("Поиск в сравнении").inputValue(),"atlas-api");
        await page.locator(".ops-compare-tools .clear-query").click();
        assert.equal(await page.getByLabel("Поиск в сравнении").inputValue(),"");
        await mode("delivery","Сборка и CI");
        await environment.selectOption("");
        await pick("pipeline_job:.github:workflows:delivery.yml:deploy-production");
        await page.locator(".ops-links").getByText("Выпуск",{exact:true}).waitFor();
        await snap("infra-delivery");
        if(width<=800) await button("К списку").click();
        await page.getByLabel("Тип ресурса").selectOption("build_stage");
        await pick("build_stage:Dockerfile:build");
        await page.locator(".ops-links .lib-row").filter({hasText:"dependencies"}).click();
        await page.locator(".data-title h2").getByText("dependencies").waitFor();
        await button("К ресурсу").click();
        await page.locator(".data-title h2").getByText("build").waitFor();
        await mode("schedules","Расписания");
        await page.getByLabel("Состояние расписания").selectOption("disabled");
        assert.equal(await page.locator(".data-list [data-id]").count(),1);
        await page.getByLabel("Состояние расписания").selectOption("");
        const search=page.getByLabel("Поиск по инфраструктуре");
        await search.fill("Yerevan");
        await search.press("Enter");
        await page.getByText("0 15 9,18 * * 1-5",{exact:true}).waitFor();
        await page.getByText("По будням в 09:15 и 18:15").waitFor();
        await snap("infra-schedule");
        await button("Открыть строку 8 в StockService.refresh").click();
        await page.locator(".lib-code .highlight").filter({hasText:"this.loadStock()"}).waitFor();
        await page.goBack();
        await page.locator(".ops-job").getByText("Asia/Yerevan").waitFor();
        if(width<=800) await button("К списку").click();
        assert.equal(await search.inputValue(),"Yerevan");
        await search.clear();
        await pick("scheduled_job:kubernetes:cleanup-expired-sessions:production");
        await page.locator(".ops-job").getByText("Forbid").waitFor();
        await page.locator(".ops-action").filter({hasText:"cleanup"}).first().getByRole("button").first().click();
        await page.locator(".data-title h2").getByText("cleanup",{exact:true}).waitFor();
        await mode("configuration","Конфигурация");
        await environment.selectOption("staging");
        await search.fill("PUBLIC_APP_URL");
        await pick("config_map:atlas-api:staging");
        await page.locator(".ops-keys").getByText("PUBLIC_APP_URL").waitFor();
        await snap("infra-config");
        if(width===390) {
          await page.setViewportSize({width:844,height:390});
          await snap("infra-rotation");
        }
        if(width===360) {
          const url=page.url().split("#")[0]+"#tab=infra";
          await page.goto(url+"&mode=compare&env=production&to=production");
          await button("Выбрать доступные окружения").click();
          await page.locator(".ops-compare-row").first().waitFor();
          await page.goto(url+"&env=removed");
          await page.getByText("В этом окружении нет объектов раздела.").waitFor();
          await button("Все окружения").click();
          await page.locator(".data-list [data-id]").first().waitFor();
        }
        assert.deepEqual(errors,[]);
        console.log("Infrastructure, environments, CI, schedule and code",width,local?"file":"HTTP","OK");
      } catch(error) {
        await page.screenshot({path:resolve(out,"infra-error-"+width+".png")});
        console.error(errors);
        throw error;
      } finally {await page.close();}
    }
    await checkScopes(browser);
  } finally {server.close();}
}
if(import.meta.url===pathToFileURL(process.argv[1]).href) {
  const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});
  try {await checkInfrastructure(browser,resolve("outputs/browser"));} finally {await browser.close();}
}


async function checkScopes(browser) {
  const root=await mkdtemp(resolve(tmpdir(),"atlas-ops-scope-"));
  const workspace=resolve(root,"atlas.workspace.yaml");
  const projects=["feed","mail","other"].map(id=>({id,path:"./"+id}));
  for (const {id} of projects) {
    const namespace=id==="other" ? "staging" : "production";
    await writeSources(resolve(root,id),{"k8s/app.yml":[
      "kind: Deployment","metadata: {name: api, namespace: "+namespace+"}","spec:",
      "  replicas: "+(id==="feed"?2:4),"  template:","    spec:","      containers: [{name: web, image: "+id+":v1}]",
    ].join("\n")});
  }
  await writeFile(workspace,JSON.stringify({version:1,id:"shop",environment:"local",projects}));
  const {outputPath}=await scanWorkspace({workspace});
  const page=await browser.newPage({locale:"ru-RU",offline:true,viewport:{width:360,height:800}});
  page.setDefaultTimeout(4000);
  try {
    await page.goto(pathToFileURL(resolve(outputPath,"viewer/system.html")).href+"#tab=infra&env=production");
    const scope=page.getByLabel("Проект инфраструктуры");
    await page.locator(".data-counter").getByText("4 из 4").waitFor();
    await scope.selectOption("feed");
    await page.locator(".data-counter").getByText("2 из 2").waitFor();
    await page.locator(".data-list button").filter({hasText:"Deployment"}).click();
    await page.locator(".ops-facts dd").getByText("2",{exact:true}).waitFor();
    await page.locator(".ops-path button").last().click();
    await page.locator(".ops-facts dd").getByText("feed:v1").waitFor();
    await scope.selectOption("other");
    await page.getByText("В этом окружении нет объектов раздела.").waitFor();
    assert.equal(await page.getByLabel("Окружение",{exact:true}).inputValue(),"production");
    assert.equal(await page.locator(".data-list [data-id]").count(),0);
    assert.ok(await page.locator(".ops-tools").evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    console.log("Project filter preserved, namesakes isolated and no environment fallback");
  } finally {await page.close();}
}
