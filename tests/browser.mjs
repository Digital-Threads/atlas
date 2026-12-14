import { checkBranches } from "./check-branches.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { serveViewer } from "../dist/index.js";
import { checkAppearance } from "./check-appearance.mjs";
import { checkScope } from "./check-scope.mjs";

const root = await mkdtemp(resolve(tmpdir(), "atlas browser "));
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
      const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce", offline: protocol === "file" });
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
} finally {
  server.close();
  await browser.close();
}
