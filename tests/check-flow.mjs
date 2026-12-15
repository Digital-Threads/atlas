import assert from "node:assert/strict";

export async function checkFlow({ page, width, path, source, t }) {
  const button = name => page.getByRole("button", { name, exact: true });
  const steps = page.locator(".steps button");
  const line = async n => {
    const active = page.locator('.line.current[data-line="' + n + '"]');
    await active.waitFor();
    assert.equal(await active.locator("code").textContent(), source[n - 1]);
    const box = await active.boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= page.viewportSize().height, "selected line on screen " + n);
  };
  const node = page.locator(".react-flow__node.selected");
  const verifyMap = async (expectedZoom = 1) => {
    await node.waitFor();
    // ResizeObserver and the graph update on different frames. Sample the selected
    // bounds, labels and transform together once the requested viewport is ready.
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const result = await page.waitForFunction(zoom => {
      const selected = document.querySelector(".react-flow__node.selected");
      const rect = selected?.getBoundingClientRect();
      const surface = document.querySelector(".surface").getBoundingClientRect();
      const scale = new DOMMatrix(getComputedStyle(document.querySelector(".react-flow__viewport")).transform).a;
      const labels = [...document.querySelectorAll(".node-card strong, .node-card b, .react-flow__edge-text")];
      if (Math.abs(scale - zoom) > .001 || labels.length !== 17 || !rect ||
          rect.x < surface.x || rect.right > surface.right || rect.y < surface.y || rect.bottom > surface.bottom ||
          !selected.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))) return false;
      return labels.map(el => el.getBoundingClientRect().height > 0 ? parseFloat(getComputedStyle(el).fontSize) * scale : 0);
    }, expectedZoom);
    const fonts = await result.jsonValue();
    assert.equal(fonts.length, 17);
    assert.ok(Math.min(...fonts) >= 12);
  };

  await button("Поиск маршрута").waitFor();
  assert.equal(await page.locator("nav .route, .steps, dialog[open]").count(),0);
  await page.locator(".dashboard .lib-stats").waitFor();
  assert.equal(await page.evaluate(() => window.__ATLAS_FLOW__.project), "atlas-nest-fixture");
  const ready = Math.round(performance.now() - t);
  await page.keyboard.press("Control+k");
  assert.ok(await page.getByRole("searchbox",{name:"Поиск по системе"}).evaluate(el=>el===document.activeElement));
  await button("Поиск маршрута").click();
  await page.getByRole("searchbox",{name:"Найти маршрут"}).fill("POST /api/users");
  await page.keyboard.press("Enter");
  await steps.nth(3).click();
  await line(10);
  assert.equal(await steps.count(), 6);
  assert.doesNotMatch(await page.locator(".steps").innerText(), /\bPost\b/);
  const mobile = width <= 760;
  if (mobile) {
    assert.equal(await page.locator(".node-card").first().isVisible(), false);
    assert.ok(await steps.evaluateAll(list => list.every(item => {
      const r = item.getBoundingClientRect();
      return r.height >= 44 && item.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    })));
  }
  if (!mobile) await verifyMap();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  await page.mouse.move(1, 1);
  await page.screenshot({ path });
  console.log(width, "ready ms", ready, "source ms", Math.round(performance.now() - t));
  await page.locator(".line[data-line='12']").click();
  await line(12);
  assert.match(await page.locator("aside").innerText(), /Возможная запись в User/);
  await page.screenshot({ path: path.replace(".png", "-orm.png") });
  if (width === 1280) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await verifyMap();
    await page.setViewportSize({ width, height: 720 });
    await verifyMap();
    await line(12);
  }
  await button("Предыдущий шаг").click();
  await line(11);
  await page.keyboard.press("ArrowUp");
  await line(10);
  if (mobile) await button("Карта").click();
  await page.waitForFunction(()=>{
    const box=document.querySelector(".surface").getBoundingClientRect();
    const cards=[...document.querySelectorAll(".surface .react-flow__node")];
    return cards.length===6 && cards.every(el=>{
      const rect=el.getBoundingClientRect();
      return rect.width>0 && rect.left>=box.left && rect.right<=box.right && rect.top>=box.top && rect.bottom<=box.bottom;
    });
  });
  await button("Исходный масштаб").click();
  await verifyMap();
  await button("Уменьшить").click();
  await button("Исходный масштаб").filter({hasText:"80%"}).waitFor();
  await button("Вся цепочка").click();
  await page.waitForFunction(()=>{
    const box=document.querySelector(".surface").getBoundingClientRect();
    return [...document.querySelectorAll(".surface .react-flow__node")].every(el=>{
      const r=el.getBoundingClientRect();
      return r.left>=box.left && r.right<=box.right && r.top>=box.top && r.bottom<=box.bottom;
    });
  });
  await button("Исходный масштаб").click();
  await button("Увеличить").click();
  await verifyMap(1.2);
  await button("Увеличить").click();
  await verifyMap(1.4);
  await button("Исходный масштаб").click();
  await button("Сменить направление").click();
  await button("Следующий шаг").click();
  await verifyMap();
  await button("Сменить направление").click();
  if (mobile) await button("Шаги").click();
  else {
    await page.locator(".react-flow__edge-text").filter({ hasText: "await" }).click();
    await line(10);
    await page.locator(".react-flow__edge-text").filter({ hasText: "вызов" }).click();
    await page.locator(".current[data-line='18']").waitFor();
    await button("Реализация").click();
    await page.locator(".current[data-line='9']").waitFor();
  }
  await steps.nth(5).click();
  await page.locator(".impact button").filter({ hasText: "Чтение" }).click();
  await page.locator(".impact button").filter({ hasText: "DELETE" }).click();
  await line(16);
  assert.match(await page.locator(".steps").innerText(), /removeUser/);
  assert.match(await page.locator("h2").innerText(), /Возможное чтение/);
  await page.keyboard.press("Escape");
  await line(12);
  await button("Пройти").click();
  await button("Пауза").click();
  assert.equal(await steps.first().getAttribute("aria-current"), "step");
  await button("Поиск маршрута").click();
  await page.getByRole("searchbox").fill("/not-present");
  await page.getByText("Маршрутов не найдено.", { exact: false }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator("dialog").waitFor({ state: "detached" });
  assert.equal(await steps.first().getAttribute("aria-current"), "step");
}
