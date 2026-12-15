// QA01. With no arguments use the public fixture. For a local report pass the
// output directory containing viewer/. Never save screenshots or print source.
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {chromium} from "playwright";
import {requestFlow,scanWorkspace} from "../dist/index.js";
import {combined} from "./fixtures/combined.mjs";
import {readFlow} from "./fixtures/offline.mjs";
import {accessibility} from "./accessibility.mjs";

async function check(browser,output) {
  const base=pathToFileURL(resolve(output,"viewer/index.html")).href;
  const index=await readFlow(output);
  assert.ok(index.workspace?.projects.length,"Expected a workspace with a request example");
  for(const width of [320,390,768,1366,1920]) {
    const touch=width<=768;
    const page=await browser.newPage({locale:"ru-RU",offline:true,hasTouch:touch,reducedMotion:"reduce",
      viewport:{width,height:width<768?844:900}});
    page.setDefaultTimeout(15000);
    let errors=0;
    page.on("pageerror",()=>errors++);
    page.on("request",r=>{if(!r.url().startsWith("file:"))errors++;});
    const hit=locator=>touch?locator.tap():locator.click();
    const params=()=>new URLSearchParams(new URL(page.url()).hash.slice(1));
    const preview=page.locator(".dashboard .request-preview");
    const map=page.locator(".project-map");
    const checkWidth=async()=>{
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth===window.innerWidth));
    };
    try {
      await page.goto(base);
      await preview.waitFor();
      assert.ok(!params().has("route"));
      await checkWidth();
      await accessibility(page,"Overview");
      await hit(preview.locator(".preview-node").nth(1));
      await page.locator(".steps button").first().waitFor({state:"attached"});
      const route=index.routes.find(r=>r.id===params().get("route"));
      assert.ok(route?.project && params().get("step")==="1");
      const handler=requestFlow(index,route.id).steps[1];
      assert.equal(handler.kind,"handler");
      const source=handler.evidence.find(e=>e.kind==="source");
      assert.ok(source?.lines.length);
      await page.locator(".file").filter({hasText:source.file}).first().waitFor({state:"attached"});
      const line=page.locator('.line.current[data-line="'+source.lines[0]+'"]').first();
      await line.waitFor();
      await page.waitForFunction(el=>{
        const r=el.getBoundingClientRect();
        return r.top>=0 && r.bottom<=innerHeight &&
          el.contains(document.elementFromPoint(r.left+Math.min(12,r.width/2),r.top+r.height/2));
      },await line.elementHandle());
      await page.goBack();
      await preview.waitFor();
      await hit(page.getByRole("button",{name:/^Карта проектов/}).first());
      const tiles=map.locator(".project-tile");
      await tiles.first().waitFor();
      assert.equal(await tiles.count(),index.workspace.projects.length);
      const search=map.getByRole("searchbox",{name:"Найти проект"});
      await search.fill(route.project);
      await hit(tiles.filter({has:page.getByText(route.project,{exact:true})}));
      const focus=map.locator(".project-focus");
      await focus.locator(".request-preview").waitFor();
      await checkWidth();
      await hit(focus.locator(".preview-node").nth(1));
      await page.locator(".steps button").first().waitFor({state:"attached"});
      assert.ok(params().get("route")===route.id && params().get("step")==="1");
      await page.goBack();
      await focus.waitFor();
      assert.ok(params().get("project")===route.project);
      assert.ok(await map.getByLabel("Найти проект").inputValue()===route.project);
      await page.reload();
      await focus.waitFor();
      assert.ok(params().get("project")===route.project);
      assert.equal(errors,0);
      console.log(width,"overview, handler source, project search, same route, history and reload OK");
    } finally { await page.close(); }
  }
}

const outputs=process.argv.slice(2);
if(!outputs.length) outputs.push((await scanWorkspace({workspace:(await combined()).workspace})).outputPath);
const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});
try {
  for(const output of outputs) await check(browser,output);
} finally { await browser.close(); }
