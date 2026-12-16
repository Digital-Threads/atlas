import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { scanWorkspace } from "../dist/index.js";
import { writeSources } from "./fixtures/scan-source.mjs";
import { roots } from "./fixtures/workspace.mjs";

export async function checkLocalGrpc(browser) {
  const root=await mkdtemp(resolve(tmpdir(),"atlas-local-grpc-"));
  const workspace=resolve(root,"atlas.workspace.yaml");
  const key='import { CATALOG_SERVICE_NAME } from "../../../gen/catalog";\n';
  const gateway=roots.gateway["src/main.ts"].replace('"Catalog"','CATALOG_SERVICE_NAME')
    .replace('@Get("cms") content() { return fetch("https://cms.invalid/pages"); }',
      '@Get("again") again() { const rpc=this.client.getService<Catalog>(CATALOG_SERVICE_NAME); return rpc.list({}); }');
  await writeSources(resolve(root,"app"),{
    "apps/gateway/src/main.ts":key+gateway,
    "apps/catalog/src/main.ts":key+roots.catalog["src/main.ts"].replace('"Catalog"','CATALOG_SERVICE_NAME'),
    ".gitignore":"gen/\n",
    "gen/catalog.ts":'export const CATALOG_SERVICE_NAME = "Catalog";',
  });
  await writeSources(resolve(root,"contract"),roots.contract);
  await writeFile(workspace,JSON.stringify({
    version:1,id:"local",environment:"local",
    projects:[{id:"shop",path:"app",grpcDeclarations:["gen/catalog.ts"]},{id:"contract",path:"contract"}],
    bindings:[{from:"shop/gateway",target:"shop/catalog",client:"client",protocol:"grpc",
      contract:"shop.v1.Catalog",definitions:"contract"}],
  }));
  const {graph,outputPath}=await scanWorkspace({workspace});
  const links=graph.workspace.links;
  assert.equal(links.length,2);
  for(const l of links){
    assert.equal(l.status,"linked");
    assert.deepEqual(l.applications,{from:"gateway",to:"catalog"});
  }
  const url=pathToFileURL(resolve(outputPath,"viewer/index.html")).href+"#"+new URLSearchParams({
    tab:"map",mode:"links",project:"shop",pick:links[0].id,
  });
  for(const width of [1280,390]){
    const page=await browser.newPage({locale:"ru-RU",viewport:{width,height:840},offline:true,reducedMotion:"reduce"});
    page.setDefaultTimeout(6000);
    try {
      await page.goto(url);
      await page.locator(".topo-context h2").getByText("gateway → catalog",{exact:true}).waitFor();
      await page.getByRole("region",{name:"Откуда взято имя сервиса"}).getByText("shop/gen/catalog.ts · L1").waitFor();
      await page.locator(".topo-chart .topo-node").getByText("catalog",{exact:true}).waitFor();
      const rows=page.locator(".topo-list .lib-row");
      assert.equal(await rows.count(),2);
      assert.equal(new Set(await rows.allTextContents()).size,2);
      assert.equal(await page.getByRole("button",{name:"В центр",exact:true}).count(),0);
      await rows.nth(1).click();
      assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("pick"),links[1].id);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      const route=graph.nodes.find(n=>n.type==="route" && n.label==="GET /pages/again");
      await page.goto(url.split("#")[0]+"#"+new URLSearchParams({route:route.id,step:2}));
      await page.locator("aside .remote > b").filter({hasText:"gateway → catalog"}).waitFor();
      assert.match(await page.locator(".steps [aria-current]").innerText(),/gRPC · catalog/);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      console.log("Two applications in one repository, generated RPC and distinct callers",width);
    } finally {await page.close();}
  }
  // Removing the generated declarations must not leave a cached transition.
  // The import hint still opens its source and Back restores the exact step.
  const token='import { CATALOG_SERVICE_NAME } from "@sdk/catalog";\n';
  await writeSources(resolve(root,"app"),{
    "apps/gateway/src/main.ts":token+gateway+`
      @Controller() class Diagnostics {
        @Get("healthz") health(){return this.check()}
        @Get("books/available") books(){return this.available()}
        check(){return true}
        available(){return []}
      }`,
    "apps/catalog/src/main.ts":token+roots.catalog["src/main.ts"].replace('"Catalog"','CATALOG_SERVICE_NAME'),
  });
  await writeFile(workspace,JSON.stringify({
    version:1,id:"local",environment:"local",projects:[{id:"shop",path:"app"}],bindings:[],
  }));
  const plain=await scanWorkspace({workspace});
  const route=plain.graph.nodes.find(n=>n.type==="route" && n.label==="GET /pages/again");
  for(const width of [1280,390]){
    const page=await browser.newPage({locale:width===390?"en-US":"ru-RU",viewport:{width,height:840},offline:true});
    page.setDefaultTimeout(6000);
    try {
      const viewer=pathToFileURL(resolve(plain.outputPath,"viewer/index.html")).href;
      await page.goto(viewer+"#tab=map&mode=projects&project=shop");
      const first=page.locator(".project-focus .preview-node").first();
      await first.waitFor();
      assert.match(await first.innerText(),/GET \/books\/available/);
      await page.goto(viewer+
        "#"+new URLSearchParams({route:route.id,step:2}));
      const hint=page.locator(".rpc-review button");
      await hint.waitFor();
      assert.equal(await page.locator(".steps button").count(),3);
      assert.match(await hint.innerText(),/apps\/catalog\/src\/main.ts/);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await hint.click();
      await page.locator(".lib-code .highlight").waitFor();
      await page.goBack();
      await hint.waitFor();
      assert.equal(await page.locator(".steps button").nth(2).getAttribute("aria-current"),"step");
    } finally {await page.close();}
  }
}
