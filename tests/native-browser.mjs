// Run in a disposable X server. Native keys reach both Chromium and AT-SPI.
// xvfb-run -a -s "-screen 0 1400x1000x24" dbus-run-session -- node tests/native-browser.mjs
// With Orca already running inside the same session, pass its --debug-file as --orca PATH.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { serveViewer } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";
import { scaleSources } from "./fixtures/scale.mjs";
import { branching } from "./fixtures/branching.mjs";

assert.match(process.env.XAUTHORITY??"",/\/xvfb-run\.[^/]+\//,"Use xvfb-run with its own Xauthority");
const out=resolve("outputs/browser");
await mkdir(out,{recursive:true});
const arg=process.argv.indexOf("--orca");
const log=arg<0?null:process.argv[arg+1];
if(arg>=0)assert.ok(log,"Missing path to Orca debug file");
const browser=await chromium.launch({headless:false,executablePath:process.env.ATLAS_CHROMIUM_PATH,
  args:["--force-renderer-accessibility","--window-size=1280,807","--window-position=0,0","--disable-background-networking"]});
const page=await browser.newPage({locale:"ru-RU",viewport:null,offline:true,reducedMotion:"reduce"});
// Chromium can reset zoom for file: URLs on a fragment or history change.
// Exercise persistent 200% zoom using the CLI's stable loopback origin.
// The generated examples below still exercise offline file navigation.
const server=await serveViewer(resolve("public/demo"),0);
const base="http://127.0.0.1:"+server.address().port+"/";
const errors=[];
page.on("pageerror",e=>errors.push(e.message));
page.on("request",r=>{if(!r.url().startsWith("file:") && !r.url().startsWith(base))errors.push("nonlocal request");});
page.setDefaultTimeout(6000);
const button=name=>page.getByRole("button",{name,exact:true});
const key=async (combo,ms=log?260:65)=>{
  // Never deliver a key to a different window, even on the virtual display.
  const title=execFileSync("xdotool",["getwindowfocus","getwindowname"],{encoding:"utf8"});
  assert.match(title,/Atlas/);
  execFileSync("xdotool",["key","--clearmodifiers",combo]);
  await wait(ms);
};
async function reach(locator,reverse=false){
  await locator.waitFor();
  for(let i=0;i<65;i++){
    if(await locator.evaluate(el=>el===document.activeElement)){
      await page.waitForFunction(()=>{
        const el=document.activeElement;
        const r=el.getBoundingClientRect();
        return el.matches(":focus-visible") && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
      });
      return;
    }
    await key(reverse?"shift+Tab":"Tab",log?110:35);
  }
  throw Error("Unreachable via Tab "+locator);
}
const activate=async (locator,reverse=false)=>{await reach(locator,reverse);await key("Return");};
const size=()=>page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio]);
const focused=locator=>locator.evaluate(el=>document.activeElement===el);
const messages=[];
let offset=0;
async function hear(text){
  if(!log)return;
  messages.push(text);
  await wait(300);
}
// Orca buffers debug output. Check the ordered utterances after closing Chromium,
// not between key presses. Do not copy AT-SPI data into CI artifacts.
async function checkSpeech(){
  if(!log)return;
  for(let attempt=0;attempt<30;attempt++){
    const contents=await readFile(log,"utf8");
    let pos=offset;
    const missing=messages.find(text=>{
      const hit=contents.indexOf("SPEECH OUTPUT: '"+text,pos);
      if(hit<0)return true;
      pos=hit+text.length;
      return false;
    });
    if(!missing){
      assert.equal(contents.slice(offset).split("SPEECH OUTPUT: 'Таблица public.profiles · SQL.").length,3);
      for(const message of messages)console.log("Orca",message);
      return;
    }
    if(attempt===29)throw Error("Missing Orca announcement for "+missing);
    await wait(100);
  }
}

try{
  await page.context().route("**/*",route=>route.request().url().startsWith(base)?route.continue():route.abort());
  await page.context().setOffline(false);
  await page.goto(base+"flow.html#route=route:POST:/api/users&step=0");
  await page.locator(".steps").waitFor();
  await page.bringToFront();
  await wait(log?1000:250);
  const [w,h,dpr]=await size();
  if(log)offset=(await readFile(log,"utf8")).length;
  const doubleZoom=async()=>{
    // Chromium can reset the zoom when navigating to another file:// export.
    if((await size())[2]!==2){
      await key("ctrl+0");
      for(let i=0;i<5;i++)await key("ctrl+plus");
      await page.waitForFunction(()=>devicePixelRatio===2);
      await page.bringToFront();
      await page.waitForFunction(()=>document.hasFocus());
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    return size();
  };
  const zoom=await doubleZoom();
  assert.equal(dpr,1);
  assert.ok(Math.abs(zoom[0]*2-w)<=1 && Math.abs(zoom[1]*2-h)<=1);
  console.log("Native zoom",w,h,"→",zoom.join(" × "));
  await key("ctrl+k");
  await page.getByRole("searchbox",{name:"Найти маршрут"}).waitFor();
  await page.keyboard.type("POST /api/users",{delay:log?45:0});
  await hear("Маршрут 1 из 1. POST /api/users");
  await key("Return");
  await hear("Шаг 1 из 6. HTTP-запрос. POST /api/users");
  const current=page.locator('.steps [aria-current="step"]');
  await reach(current);
  for(let i=0;i<5;i++)await key("Down",log?440:80);
  const last=page.locator(".steps button").last();
  assert.ok(await focused(last));
  // In browse mode Orca moves the reading position. Enter activates the button.
  if(!await last.getAttribute("aria-current"))await key("Return");
  await page.locator(".current[data-line='12']").waitFor();
  assert.ok(await focused(current));
  await hear("Шаг 6 из 6. Запись. User. Предположение. src/users.service.ts, строка 12");
  const impact=button("Связи и влияние");
  await activate(impact);
  await activate(button("Что затронет"));
  await page.locator(".ia-counts").waitFor();
  await hear("Входов 8 · Путей 21");
  await key("ctrl+k");
  await page.keyboard.type("UsersService.create",{delay:log?45:0});
  await page.locator('.lib-results button[data-id="method:UsersService.create"]').waitFor();
  await key("Down");
  await key("Return");
  await hear("Карточка · UsersService.create");
  await activate(button("К списку"));
  await page.waitForFunction(()=>document.activeElement.dataset.id==="method:UsersService.create");
  await key("Escape");
  assert.ok(await focused(impact));
  const overview=button("Обзор системы");
  await activate(overview,true);
  await activate(page.locator(".lib-stats button").filter({hasText:"Таблицы"}));
  const picker=button("Выбрать таблицу");
  await activate(picker);
  await page.getByLabel("Найти таблицу").waitFor();
  await page.keyboard.type("table:profiles",{delay:log?45:0});
  await hear("1 из 12. public.profiles · SQL");
  await key("Return");
  await page.locator(".db-panel h2").filter({hasText:"profiles"}).waitFor();
  await hear("Таблица public.profiles · SQL. Связь 1 из 2. Исходящая. Внешний ключ. public.users.");
  assert.ok(await focused(picker));
  await activate(page.locator(".db-panel").getByRole("button",{name:"К таблице public.users",exact:true}));
  const relation=page.locator(".db-screen > [role=status]");
  await relation.filter({hasText:/public\.users.*Входящая.*public\.profiles/}).waitFor();
  await hear(await relation.textContent());
  assert.deepEqual(await size(),zoom);
  await key("alt+Left");
  await relation.filter({hasText:/public\.profiles.*Исходящая.*public\.users/}).waitFor();
  await hear("Таблица public.profiles · SQL. Связь 1 из 2. Исходящая. Внешний ключ. public.users.");
  await key("alt+Left");
  await page.waitForFunction(()=>!location.hash.includes("table%3Aprofiles"));
  await hear("Таблица drizzle_events");
  await key("Escape");
  assert.ok(await focused(overview));
  assert.deepEqual(await size(),zoom);
  await page.context().setOffline(true);
  await page.context().unroute("**/*");

  await page.emulateMedia({forcedColors:"active",reducedMotion:"reduce"});
  const example=async (files,file)=>{
    const {outputPath}=await scanSource(files);
    return pathToFileURL(resolve(outputPath,"viewer",file)).href;
  };
  await page.goto(await example(scaleSources(),"system.html"));
  await page.locator(".lib-stats").waitFor();
  assert.deepEqual(await doubleZoom(),zoom);
  await key("ctrl+k");
  await page.keyboard.type("/c99/r9",{delay:log?50:0});
  const route=page.locator(".lib-results button").filter({hasText:"GET /c99/r9"}).first();
  await route.waitFor();
  await key("Down");
  await key("Return");
  await page.locator(".lib-detail h2").filter({hasText:"GET /c99/r9"}).waitFor();
  await hear("Карточка · GET /c99/r9");
  await activate(button("В избранное"));
  await key("alt+Left");
  await page.waitForFunction(()=>document.activeElement.closest(".lib-results"));
  await key("alt+Right");
  await button("Сохранено").waitFor();
  await key("ctrl+r",500);
  await button("Сохранено").waitFor();
  assert.deepEqual(await doubleZoom(),zoom);
  await activate(button("К списку"));
  assert.ok(await focused(route));
  console.log("Forced colors, deep search, bookmark and history passed");

  await page.goto((await example(branching,"flow.html"))+"#route=route:GET:/work/submit&step=0");
  await page.locator(".steps").waitFor();
  assert.deepEqual(await doubleZoom(),zoom);
  await key("ctrl+k");
  await page.getByRole("searchbox",{name:"Найти маршрут"}).waitFor();
  await page.keyboard.type("GET /work/submit",{delay:log?45:0});
  await key("Return");
  await page.locator(".route").filter({hasText:"/work/submit"}).waitFor();
  await activate(button("Пройти"));
  await button("Показать шаг 4").waitFor();
  assert.ok(await button("Пройти").isDisabled());
  await activate(button("Показать шаг 4"));
  await page.locator(".line.current[data-line='14']").waitFor();
  await activate(button("Показать шаг 5"));
  await page.locator(".line.current[data-line='16']").waitFor();
  await hear("Шаг 5 из 7. Метод. WorkerService.retry. src/main.ts, строка 16");
  await key("ctrl+k");
  await page.getByRole("searchbox",{name:"Найти маршрут"}).waitFor();
  await key("Escape");
  await page.locator(".line.current[data-line='16']").waitFor();
  assert.match(await current.innerText(),/WorkerService\.retry/);
  assert.deepEqual(await size(),zoom);
  console.log("Keyboard playback stopped before the branch, selected step and evidence agreed");
  assert.deepEqual(errors,[]);
  const empty=await example({},"index.html");
  await page.goto(empty);
  await page.getByText("HTTP-маршрутов нет").waitFor();
  assert.deepEqual(await doubleZoom(),zoom);
  await key("ctrl+k");
  await page.keyboard.type("absent",{delay:log?50:0});
  await page.locator(".no-search-result").waitFor();
  await wait(log?1200:450);
  await hear("Совпадений нет. Попробуйте часть пути или имя метода.");
  await page.goto(empty+"#tab=data&id=removed");
  await page.getByRole("region",{name:"Объект отсутствует"}).waitFor();
  await hear("Объект отсутствует");
  await activate(button("К списку"));
  await page.locator(".lib-detail").waitFor({state:"detached"});
  await page.waitForFunction(()=>document.activeElement.matches("input"));
  const calls=Array.from({length:24},()=> "this.check();").join("\n");
  const recursive=await example({"src/demo.ts":`@Controller("loop") class CycleController {
    @Get() run(){ ${calls} this.again() }
    check(){}
    again(){ this.run() }
  }`},"index.html");
  await page.goto(recursive+"#route=route:GET:/loop&step=0");
  await current.waitFor();
  assert.deepEqual(await doubleZoom(),zoom);
  // Browse mode reserves End for navigation in the document. Use the
  // same step picker that is available to mouse and keyboard users.
  const jump=button("Найти шаг");
  await activate(jump);
  await page.getByRole("dialog",{name:"Найти шаг"}).getByRole("searchbox").waitFor();
  await page.keyboard.type("28",{delay:log?60:0});
  await key("Return");
  const status=page.locator(".transport [role=status]");
  await status.filter({hasText:"Раскрытие цикла остановлено."}).waitFor();
  assert.ok(await focused(jump));
  await hear("Шаг 28 из 28. Метод. CycleController.run. src/demo.ts, строка 27. Повторный вызов. Раскрытие цикла остановлено.");
  await activate(button("Предыдущий шаг"),true);
  await current.filter({hasText:"CycleController.again"}).waitFor();
  assert.ok(await focused(button("Предыдущий шаг")));
  await hear("Шаг 27 из 28. Метод. CycleController.again. src/demo.ts, строка 25");
  assert.deepEqual(errors,[]);
  console.log("Native keyboard, missing ID, empty routes, cycle, source, Impact, catalog, table and Back passed");
}catch(e){
  // Playwright screenshots can reset native zoom. Capture only on failure.
  console.error(await size(),await page.evaluate(()=>document.activeElement.outerHTML.slice(0,140)));
  await page.screenshot({path:resolve(out,"native-failure.png")});
  throw e;
}finally{server.close();await browser.close();}
await checkSpeech();
