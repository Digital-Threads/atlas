import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

export async function checkAppearance(page, path, width, viewer) {
  const button = name => page.getByRole("button", { name, exact: true });
  const open = async () => {
    await button("Оформление").click();
    await page.getByRole("dialog", { name: "Оформление" }).waitFor();
  };
  const closed = () => page.locator("dialog").waitFor({ state: "detached" });
  const style = (selector, attr) => page.locator(selector).first().evaluate((el, key) => getComputedStyle(el)[key], attr);
  const active = async expected => {
    assert.equal(await style(".play", "backgroundColor"), expected);
    assert.equal(await style('.steps [aria-current] b', "backgroundColor"), expected);
    // Narrow screens only mount the diagram when the user opens it.
    if (width <= 760 && await button("Карта").isVisible()) await button("Карта").click();
    assert.equal(await style(".react-flow__node.selected", "borderTopColor"), expected);
    assert.equal(await style('.react-flow__edge[data-id="link-3"] .react-flow__edge-path', "stroke"), expected);
    assert.equal(await style(".react-flow__node.guess", "backgroundColor"), "rgb(255, 246, 228)");
  };
  await page.locator(".steps button").nth(3).click();
  await page.reload();
  await page.locator(".current[data-line='10']").waitFor();
  if (width <= 760) await button("Карта").click();
  await button("Исходный масштаб").click();
  await button("Увеличить").click();
  await page.getByText("120%", { exact: true }).waitFor();
  if (width <= 760) {
    await button("Шаги").click();
    await button("Карта").click();
    await page.getByText("120%", { exact: true }).waitFor();
  }
  await button("Обзор системы").click();
  await button("Закрыть обзор").click();
  await page.getByText("120%", { exact: true }).waitFor();
  await open();
  await button("Лагуна").click();
  await button("Мягкие").click();
  await active("rgb(0, 118, 110)");
  assert.equal(await style(".play", "borderTopLeftRadius"), "18px");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await page.screenshot({ path: path.replace(".png", "-settings.png") });
  await page.keyboard.press("Escape");
  await closed();
  await active("rgb(35, 86, 218)");
  assert.equal(await style(".play", "borderTopLeftRadius"), "8px");
  await open();
  await button("Ирис").click();
  await button("Прямые").click();
  await button("Применить").click();
  await closed();
  await active("rgb(112, 64, 197)");
  assert.equal(await style(".play", "borderTopLeftRadius"), "3px");
  await page.getByText("120%", { exact: true }).waitFor();
  await page.locator(".current[data-line='10']").waitFor();
  await page.reload();
  await active("rgb(112, 64, 197)");
  await page.screenshot({ path: path.replace(".png", "-violet.png") });
  await open();
  await button("Сбросить").click();
  await button("Применить").click();
  await closed();
  await active("rgb(35, 86, 218)");

  const file = resolve(viewer, "theme.local.css");
  try {
    await writeFile(file, ":root { --accent: #9b315f; --button-radius: 7px; }");
    await page.reload();
    await active("rgb(155, 49, 95)");
    assert.equal(await style(".play", "borderTopLeftRadius"), "7px");
  } finally {
    await writeFile(file, "/* reset */");
  }
  await page.addInitScript(() => Object.defineProperty(window, "localStorage", {
    get() { throw new Error("storage disabled"); },
  }));
  await page.reload();
  await open();
  await button("Лагуна").click();
  await button("Применить").click();
  await closed();
  await active("rgb(0, 118, 110)");
}
