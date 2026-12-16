import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { delimiter, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import { combined } from "./fixtures/combined.mjs";

test("W08 · serve and open resolve the manifest output and guard a different snapshot",async()=>{
  const {workspace,manifest,dir}=await combined();
  const cli=resolve("dist/cli/index.js");
  const args=["--workspace",workspace,"--output","custom view"];
  const folder=resolve(dir,"custom view");
  const run=(command,...extra)=>spawnSync(process.execPath,[cli,command,...args,...extra],{
    encoding:"utf8",env:{...process.env,PATH:dir+delimiter+process.env.PATH,ATLAS_OPEN_TEST:resolve(dir,"opened")},
  });
  const scan=run("scan");
  assert.equal(scan.status,0,scan.stderr);
  if (process.platform==="linux") {
    await writeFile(resolve(dir,"xdg-open"),'#!/bin/sh\nprintf "%s" "$1" > "$ATLAS_OPEN_TEST"\n',{mode:0o755});
    const opened=run("open");
    assert.equal(opened.status,0,opened.stderr);
    for(let i=0;i<40;++i) {
      if (await readFile(resolve(dir,"opened"),"utf8").catch(()=>"")) break;
      await pause(25);
    }
    assert.equal(await readFile(resolve(dir,"opened"),"utf8"),resolve(folder,"viewer/system.html"));
  }
  const probe=createServer();
  probe.listen(0,"127.0.0.1");
  await once(probe,"listening");
  const {port}=probe.address();
  await new Promise(resolve=>probe.close(resolve));
  const headless = process.platform === "linux";
  const server=spawn(process.execPath,[cli,"serve",...args,"--port",String(port),...(headless ? ["--open"] : [])],{
    stdio:["ignore","pipe","pipe"], env:headless ? {...process.env,PATH:folder} : process.env,
  });
  try {
    const [line]=await once(server.stdout,"data",{signal:AbortSignal.timeout(8000)});
    assert.ok(line.toString().includes("localhost:"+port));
    if (headless) {
      const [message] = await once(server.stderr,"data",{signal:AbortSignal.timeout(8000)});
      assert.ok(message.toString().includes("Open http://localhost:" + port + " manually."));
    }
    const base="http://127.0.0.1:"+port+"/";
    assert.match(await (await fetch(base)).text(),/data-view="system"/);
    const graph=await (await fetch(base+"graph.json")).json();
    assert.equal(graph.workspace.id,manifest.id);
    assert.equal(graph.workspace.revision,JSON.parse(run("report","--json").stdout).revision);
  } finally {server.kill();}
  const before=await readFile(resolve(folder,"graph.json"),"utf8");
  manifest.environment="staging";
  await writeFile(workspace,JSON.stringify(manifest));
  assert.match(run("report","--json").stderr,/different workspace or environment/);
  assert.match(run("merge-runtime").stderr,/different workspace or environment/);
  assert.equal(await readFile(resolve(folder,"graph.json"),"utf8"),before);
  assert.equal(run("scan").status,0);
  assert.equal(JSON.parse(await readFile(resolve(folder,"graph.json"),"utf8")).workspace.environment,"staging");
});
