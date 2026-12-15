import { measureDemo } from "./lab/demo.mjs";
import { compare } from "./visual.mjs";
import { accessibility } from "./accessibility.mjs";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, cp } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { chromium } from "playwright";
import { buildRequestIndex, requestFlow } from "../dist/index.js";

const out=resolve("outputs/browser");
await mkdir(out,{recursive:true});
const examples=JSON.parse(await readFile("public/demo/examples.json","utf8"));
const root=await mkdtemp(resolve(tmpdir(),"atlas site "));
const sample="tests/fixtures/nest-app";
await cp(sample,resolve(root,sample),{recursive:true,filter:p=>!p.endsWith(".atlas")});
const prefix = process.argv.slice(2).find(arg=>!arg.startsWith("--"));
const cli=prefix ? resolve(prefix,"node_modules/@dthreads/atlas/dist/cli/index.js") : resolve("dist/cli/index.js");

async function serve(script,args,cwd) {
  const probe=createServer().listen(0,"127.0.0.1");
  await once(probe,"listening");
  const port=probe.address().port;
  probe.close();
  await once(probe,"close");
  const child=spawn(process.execPath,[script,...args,String(port)],{cwd,stdio:"inherit"});
  const url="http://127.0.0.1:"+port;
  for(let i=0;i<150 && child.exitCode===null;i++){
    if(await fetch(url).then(r=>r.ok,()=>false)) return {child,url};
    await new Promise(r=>setTimeout(r,100));
  }
  child.kill();
  throw new Error("Server did not become ready");
}

const browser=await chromium.launch({ executablePath: process.env.ATLAS_CHROMIUM_PATH });
let site,local;
try {
  site=await serve(resolve("node_modules/next/dist/bin/next"),["start","-H","127.0.0.1","-p"],process.cwd());
  if(process.argv.includes("--timings"))await measureDemo(browser,site.url,examples[0].nodes.at(-1));
  for(const [width,height] of [[1440,900],[1280,720],[390,844],[360,800],[768,1024],[1024,768],[320,568]]){
    const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:1,reducedMotion:"reduce",locale:"en-US",timezoneId:"UTC"});
    const errors=[];
    await context.route("**/*",route=>{
      const url=new URL(route.request().url());
      if(url.origin===site.url || url.origin===local?.url) return route.continue();
      errors.push("Unexpected network request: "+url.origin);
      return route.abort();
    });
    await context.tracing.start({screenshots:true,snapshots:true});
    const page=await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror",e=>errors.push(e.message));
    const checkSize=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    const link=name=>page.getByRole("link",{name,exact:true});
    const button=name=>page.getByRole("button",{name,exact:true});
    const visit=async()=>{
      await page.goto(site.url);
      await page.evaluate(()=>document.fonts.ready);
      await checkSize();
    };
    try {
      await visit();
      const shot=async name=>page.screenshot({path:resolve(out,name+"-"+width+".png"),animations:"disabled"});
      await shot("site");
      if([390,1280].includes(width)) await accessibility(page,"Website "+width);
      await link("Explore demo").click();
      assert.equal(await page.evaluate(()=>document.activeElement.id),"demo");
      assert.ok(await page.evaluate(()=> {
        const rect=s=>document.querySelector(s).getBoundingClientRect();
        return rect("h1").bottom<rect(".scene").top && [...document.querySelectorAll(".node")].every(el=>{
          const r=el.getBoundingClientRect(), box=rect(".scene");
          return r.left>=box.left && r.right<=box.right && r.top>=box.top && r.bottom<=box.bottom && el.querySelector('.label').getBoundingClientRect().right<=r.right;
        });
      }));
      const step=examples[0].nodes.at(-1);
      await page.locator(".node").last().click();
      await page.locator('.summary h3').getByText(step.label,{exact:true}).waitFor();
      await checkSize();
      await shot("site-demo");
      if([1280,390].includes(width)) await compare(page,out,"website-"+width);
      await button("Previous step").click();
      await button("Next step").click();
      await button("GET").click();
      await page.locator('.node[data-kind="read"]').click();
      assert.equal(await page.locator(".node").count(),3);
      await button("POST").click();
      await page.locator(".node").last().click();
      const hash=new URL(await link("Full viewer").evaluate(a=>a.href)).hash;
      const line=".line.current[data-line='"+step.line+"'] code";
      await link("Full viewer").click();
      await page.locator(line).waitFor();
      assert.equal(await page.locator(line).textContent(),step.code.split("\n")[step.line-step.first]);
      await checkSize();
      if([1280,390].includes(width)) await compare(page,out,"request-"+width);
      await visit();
      await context.grantPermissions(["clipboard-read","clipboard-write"],{origin:site.url});
      await button("Copy Install & build").click();
      await page.getByText("Copied",{exact:true}).waitFor();
      assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),"npm ci\nnpm run build:cli");
      await context.clearPermissions();
      await page.evaluate(()=>Object.defineProperty(navigator,"clipboard",{value:{writeText:()=>Promise.reject(new Error("denied"))}}));
      await page.locator(".actions").getByText("Run locally").click();
      const commands=await page.locator(".command code").allTextContents();
      assert.equal(commands[0],"npm ci\nnpm run build:cli");
      await button("Copy Scan & serve").click();
      await page.getByText(/Text selected/).waitFor();
      assert.equal(await page.evaluate(()=>getSelection().toString()),commands[1]);
      await shot("site-local");
      await button("Your project").click();
      assert.match(await page.locator(".command code").last().innerText(),/my-nest-app/);
      await checkSize();
      if(width===1440){
        const [scan,serveCommand]=commands[1].split("\n").map(s=>s.split(" "));
        for (const [cmd,entry,action,...args] of [scan,serveCommand]) {
          assert.equal(cmd,"node"); assert.equal(entry,"dist/cli/index.js");
          assert.deepEqual(args,["--path",sample]);
          assert.ok(["scan","serve"].includes(action));
        }
        execFileSync(process.execPath,[cli,...scan.slice(2)],{cwd:root});
        const graph=JSON.parse(await readFile(resolve(root,sample,".atlas/graph.json"),"utf8"));
        const index=buildRequestIndex(graph);
        for(const route of examples){
          const {steps}=requestFlow(index,route.id);
          assert.deepEqual(route.nodes.map(n=>n.label),steps.slice(1).map(n=>n.label));
          for(const node of route.nodes) assert.equal(index.methods[steps[node.step].evidence[0].owner].code,node.code);
        }
        local=await serve(cli,[...serveCommand.slice(2),"--port"],root);
      }
      assert.equal(await page.locator(".local a").getAttribute("href"),"http://localhost:4317/flow.html");
      await page.goto(local.url+"/flow.html");
      await page.locator(".dashboard").waitFor();
      await page.getByRole("button",{name:"Route search"}).click();
      await page.getByRole("searchbox",{name:"Find route"}).fill("POST /api/users");
      await page.keyboard.press("Enter");
      await page.locator(".steps button").nth(step.step).click();
      await page.locator(line).waitFor();
      await page.goto(local.url+"/flow.html"+hash);
      await page.locator(line).waitFor();
      assert.equal(await page.locator(line).textContent(),step.code.split("\n")[step.line-step.first]);
      assert.deepEqual(errors,[]);
      if (width===390 || width===1280) {
        const offline=await browser.newPage({locale:"ru-RU",offline:true,viewport:{width,height}});
        try {
          offline.on("request",r=>{if(!r.url().startsWith("file:"))errors.push(r.url());});
          await offline.goto(pathToFileURL(resolve("outputs/offline/index.html")).href);
          await offline.getByRole("link",{name:"Explore demo"}).click();
          await offline.locator(".node").last().click();
          await offline.getByRole("link",{name:"Full viewer"}).click();
          await offline.locator(line).waitFor();
          assert.deepEqual(errors,[]);
        } finally { await offline.close(); }
      }
      console.log(width,"site → sample → local CLI viewer, source line",step.line);
      await context.tracing.stop();
    } catch(error) {
      await page.screenshot({path:resolve(out,"site-error.png")});
      await context.tracing.stop({path:resolve(out,"site-trace.zip")});
      console.error(width,errors);
      throw error;
    } finally { await context.close(); }
  }
} finally {
  site?.child.kill();local?.child.kill();
  await browser.close();
}
