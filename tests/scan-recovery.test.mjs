import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { readFile, writeFile, readdir, unlink } from "node:fs/promises";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { hostname } from "node:os";
import { scanSource } from "./fixtures/scan-source.mjs";
import { scanProject } from "../dist/index.js";

test("interrupted scan recovers a dead local writer once, preserving other files",async()=>{
  const {outputPath}=await scanSource({"src/x.ts":'@Controller() class X { @Get() test(){return true} }'});
  const path=name=>resolve(outputPath,name);
  const lock=path(".atlas-write.lock");
  const run=()=>scanProject({projectPath:resolve(outputPath,".."),outputPath});
  const before=await readFile(path("graph.json"),"utf8");
  const theme=path("viewer/theme.local.css");
  await writeFile(theme,"/* keep */");
  const proc=spawn(process.execPath,["-e","setInterval(()=>{},1000)"]);
  try {
    await once(proc,"spawn");
    await writeFile(lock,String(proc.pid));
    let done=false;
    const running=run().then(()=>{done=true;});
    await new Promise(resolve=>setTimeout(resolve,180));
    assert.equal(done,false);
    assert.equal(await readFile(lock,"utf8"),String(proc.pid));
    assert.equal(await readFile(path("graph.json"),"utf8"),before);
    const closed=once(proc,"close");
    proc.kill();
    await closed;
    await running;
    await writeFile(lock,proc.pid+"\n"+hostname());
    await Promise.all([run(),run(),run()]);
    assert.ok(!(await readdir(outputPath)).some(n=>n.startsWith(".atlas-write.lock")));
    assert.equal(await readFile(theme,"utf8"),"/* keep */");
    assert.deepEqual(JSON.parse(await readFile(path("graph.json"))).nodes,JSON.parse(before).nodes);
    await writeFile(lock,"not a PID");
    await assert.rejects(run(),/Cannot verify output lock/);
    assert.equal(await readFile(lock,"utf8"),"not a PID");
    await unlink(lock);
  }finally{if(!proc.killed)proc.kill()}
});
