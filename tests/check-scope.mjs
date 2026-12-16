import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { scanProject } from "../dist/index.js";
import { duplicateRoutes } from "./fixtures/duplicate-routes.mjs";

export async function checkScope(browser, out) {
  const projectPath = await mkdtemp(resolve(tmpdir(), "atlas-apps-"));
  const pkg = { name: "atlas-multi-app", dependencies: { "@nestjs/core": "11.0.0", "@nestjs/common": "11.0.0" } };
  for (const [name, text] of Object.entries({ "package.json": JSON.stringify(pkg), ...duplicateRoutes() })) {
    const file = resolve(projectPath, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  const { outputPath } = await scanProject({ projectPath });
  for (const [width, height] of [[1280, 720], [390, 844]]) {
    const page = await browser.newPage({locale:"ru-RU", offline: true, viewport: { width, height } });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(pathToFileURL(resolve(outputPath, "viewer/flow.html")).href);
    for (const app of ["admin", "store"]) {
      await page.locator(".search").click();
      await page.getByRole("searchbox",{name:"Найти маршрут"}).fill("GET /v1/orders");
      await page.keyboard.press("Enter");
      await page.getByText("Этот адрес есть", { exact: false }).waitFor();
      const variants = page.locator(".results button");
      assert.equal(await variants.count(), 2);
      if (app === "admin") {
        await page.screenshot({ path: resolve(out, "scope-" + width + ".png") });
        await page.keyboard.press("ArrowDown");
        await page.keyboard.press("Enter");
      } else {
        const apps = page.getByRole("combobox", { name: "Приложение" });
        await apps.selectOption({ label: "store · 2" });
        assert.equal(await variants.count(), 1);
        assert.equal(await page.getByRole("searchbox",{name:"Найти маршрут"}).inputValue(), "GET /v1/orders");
        await variants.filter({ hasText: "store" }).click();
      }
      await page.locator(".route small").filter({ hasText: app }).waitFor();
      await page.locator(".steps button").last().click();
      await page.locator(".line.current").filter({ hasText: app + ".invalid" }).waitFor();
      assert.ok((await page.locator(".file").innerText()).includes("apps/" + app));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
    await page.keyboard.press("Escape");
    assert.equal(await page.locator(".route small").innerText(), "admin");
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Application selection checked on 1280 and 390");
}
