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
      console.log("Two applications in one repository, generated RPC and distinct callers",width);
    } finally {await page.close();}
  }
}
