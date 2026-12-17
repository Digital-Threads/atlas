import { testDirectory } from "./temp.mjs";
import { checkFlowClarity } from "./check-flow-clarity.mjs";
import { checkBranchView } from "./check-branch-view.mjs";
import { scanSource } from "./fixtures/scan-source.mjs";
import { checkBranches } from "./check-branches.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { serveViewer } from "../dist/index.js";
import { checkAppearance } from "./check-appearance.mjs";
import { checkScope } from "./check-scope.mjs";

const root = testDirectory("atlas browser ");
const out = resolve("outputs/browser");
await mkdir(out, { recursive: true });
await cp("tests/fixtures/nest-app", root, { recursive: true, filter: p => !p.endsWith(".atlas") });
const start = performance.now();
execFileSync(process.execPath, [resolve("dist/cli/index.js"), "scan", "--path", root, "--no-cache"], { cwd: root });
console.log("scan ms", Math.round(performance.now() - start));
const viewer = resolve(root, ".atlas/viewer");
const source = (await readFile(resolve(root, "src/users.service.ts"), "utf8")).split(/\r?\n/);
assert.match(source[9], /await fetch/);
assert.match(source[11], /user\.create/);
const browser = await chromium.launch({ executablePath: process.env.ATLAS_CHROMIUM_PATH });
const server = await serveViewer(viewer, 0);
console.log("Chromium", browser.version());
try {
  for (const protocol of ["file", "http"]) {
    const url = protocol === "file" ? pathToFileURL(viewer + "/").href : "http://127.0.0.1:" + server.address().port + "/";
    for (const [width, height] of [[1280, 720], [1440, 900], [390, 844]]) {
      const page = await browser.newPage({locale:"ru-RU", viewport: { width, height }, reducedMotion: "reduce", offline: protocol === "file" });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on("pageerror", e => errors.push(e.message));
      page.on("console", e => { if (e.type() === "error") errors.push(e.text()); });
      page.on("request", request => { if (!request.url().startsWith(url) && !request.url().startsWith("data:")) errors.push(request.url()); });
      const path = resolve(out, ["flow", protocol, width].join("-") + ".png");
      const t = performance.now();
      await page.goto(url + "flow.html");
      {
        const { checkFlow } = await import("./check-flow.mjs");
        await checkFlow({ page, width, source, path, t });
        if (width !== 1440) {
          try { await checkAppearance(page, path, width, viewer); }
          catch (error) {
            console.error(errors, await page.locator(".react-flow__edge").count());
            await page.screenshot({ path: resolve(out, "appearance-error.png") });
            throw error;
          }
        }
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  }
  await checkScope(browser, out);
  await checkBranches(browser,out);
  await checkFlowClarity(browser,out);
  await checkBranchView(browser,out);
  const calls=Array.from({length:330},(_,i)=>"this.record("+i+");").join("\n");
  const deep=await scanSource({"src/main.ts":`import { Controller, Get } from "@nestjs/common";
    @Controller("bulk") export class BulkController {
      @Get() run(){ ${calls} }
      record(value:number){ return value; }
    }`});
  const page=await browser.newPage({locale:"ru-RU",offline:true,viewport:{width:390,height:844},reducedMotion:"reduce"});
  page.setDefaultTimeout(7000);
  const route=deep.graph.nodes.find(n=>n.type==="route");
  await page.goto(pathToFileURL(resolve(deep.outputPath,"viewer/index.html")).href+"#route="+encodeURIComponent(route.id));
  await page.getByRole("button",{name:/Загрузить ещё/}).click();
  const steps=page.locator(".steps button");
  assert.equal(await steps.count(),332);
  await steps.last().click();
  await page.reload();
  await page.locator(".steps [aria-current=step]").getByText("332",{exact:true}).waitFor();
  assert.equal(await page.getByRole("button",{name:/Загрузить ещё/}).count(),0);
  console.log("Request expands beyond the first batch and restores step 332");

  const longRead=await scanSource({"src/main.ts":`@Entity("receipts") class Receipt {}
    @Controller("deep") export class DeepController {
      constructor(@InjectRepository(Receipt) private repo:Repository<Receipt>) {}
      @Get() run(){ ${calls}
        return this.repo.findOne({});
      }
      record(value:number){return value;}
    }`});
  const table=longRead.graph.nodes.find(n=>n.type==="table" && n.label==="receipts");
  await page.goto(pathToFileURL(resolve(longRead.outputPath,"viewer/index.html")).href+
    "#"+new URLSearchParams({tab:"data",root:table.id,section:"code"}));
  const findDeep=page.locator(".db-panel .access-results").getByRole("button",{name:/GET .*deep/});
  await page.getByRole("button",{name:"Проверить ещё 320 шагов"}).click();
  await findDeep.click();
  await page.locator(".steps [aria-current=step]").getByText("333",{exact:true}).waitFor();
  await page.reload();
  await page.locator(".steps [aria-current=step]").getByText("333",{exact:true}).waitFor();
  await page.goBack();
  await findDeep.waitFor();
  console.log("UX07 · table opens step 333 and restores expanded results after Back");
  await page.close();
} finally {
  server.close();
  await browser.close();
}
