// A portable distribution must support file navigation without a server.
// Run with an extracted bundle path or the output of npm run build:offline.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, firefox, webkit } from "playwright";

const browsers={chromium,firefox,webkit};
const folder=resolve(process.argv[2]??"outputs/offline");
const url=pathToFileURL(resolve(folder,"index.html")).href;
const targets=process.argv.length>3 ? process.argv.slice(3) : Object.keys(browsers);
for(const target of targets) {
  const browser=await browsers[target].launch();
  try {
    for(const width of [390,1280]){
      const errors=[];
      // WebKit's offline switch also blocks file:// navigation. Reject network
      // traffic explicitly there, and assert no request was attempted below.
      const page=await browser.newPage({locale:"ru-RU",viewport:{width,height:width===390?844:720},offline:target!=="webkit",reducedMotion:"reduce"});
      await page.route(/^https?:/,route=>route.abort());
      page.setDefaultTimeout(6500);
      page.on("pageerror",e=>errors.push(e.message));
      page.on("request",r=>{if(!r.url().startsWith("file:"))errors.push(r.url());});
      const button=name=>page.getByRole("button",{name,exact:true});
      try {
        await page.goto(url);
        await page.getByRole("link",{name:"Explore demo"}).click();
        await button("GET").click();
        await page.locator('.node[data-kind="read"]').click();
        await button("POST").click();
        await page.locator('.node[data-kind="write"]').click();
        assert.equal(await page.locator(".file b").textContent(),"L12");
        await page.getByRole("link",{name:"Full viewer"}).click();
        await page.locator('.line.current[data-line="12"]').waitFor();
        await button("Связи и влияние").click();
        await button("Что затронет").click();
        await page.locator(".ia-counts").waitFor();
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        await page.keyboard.press("Escape");
        await page.locator('.line.current[data-line="12"]').waitFor();
        await button("Поиск маршрута").click();
        await page.getByRole("searchbox").fill("GET /api/users");
        await page.keyboard.press("Enter");
        await page.locator(".route b").getByText("GET",{exact:true}).waitFor();
        assert.deepEqual(errors,[]);
        console.log(target,browser.version(),width,"file → demo → source → impact → return → search");
      } catch(error) {
        console.error(target,width,errors);
        await page.screenshot({path:resolve("outputs/browser",target+"-failure.png")});
        throw error;
      } finally { await page.close(); }
    }
  } finally { await browser.close(); }
}
