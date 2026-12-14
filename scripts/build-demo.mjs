import assert from "node:assert/strict";
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { buildRequestIndex, requestFlow, scanProject } from "../dist/index.js";

// Only the reviewed public fixture may be used. Never read local scans, new
// files dropped into the sample, .env files, installed packages or caches.
const fixture = resolve("tests/fixtures/nest-app");
const destination = resolve("public/demo");
const root = await mkdtemp(resolve(tmpdir(),"atlas-site-"));
try {
  const inputs = JSON.parse(await readFile("scripts/demo-inputs.json","utf8"));
  for (const path of inputs) {
    assert.ok(!path.includes("..") && !path.startsWith(".env") && /^[\w./-]+$/.test(path) && !path.startsWith("/"));
    const source = resolve(fixture,path);
    assert.ok((await lstat(source)).isFile());
    assert.equal(await realpath(source),resolve(await realpath(fixture),path));
    await mkdir(dirname(resolve(root,path)),{recursive:true});
    await copyFile(source,resolve(root,path));
  }

  const {graph,outputPath} = await scanProject({projectPath:root,incremental:false});
  const index = buildRequestIndex(graph);
  const examples = ["POST","GET"].map(verb => {
    const id = "route:" + verb + ":/api/users";
    const {steps} = requestFlow(index,id);
    // Layout is specific to the fixture. Fail the build if its topology changes.
    assert.deepEqual(steps.map(s=>s.parent), verb==="POST" ? [undefined,0,1,2,2,2] : [undefined,0,1,2]);
    return {id, verb, path:steps[0].label.slice(verb.length+1),
      nodes:steps.slice(1).map(({kind,label,evidence},i)=>{
        const site=evidence[0];
        const method=index.methods[site.owner];
        assert.ok(method?.code && method.file === site.file);
        const line=site.lines[0];
        assert.ok(method.code.split("\n")[line-method.line]?.trim());
        return {label,kind,step:i+1,file:site.file,line,first:method.line,code:method.code,
          inferred:evidence.some(e=>e.kind==="inferred")};
      })};
  });
  await mkdir(destination,{recursive:true});
  for (const file of ["flow.html","system.html","index.html","theme.css","theme.local.css",
    "flow.css","flow.js","flow-data.js","catalog-data.js","method-data.js","THIRD-PARTY.txt"]) {
    const contents=await readFile(resolve(outputPath,"viewer",file),"utf8");
    assert.ok(!contents.includes(root) && !contents.includes(JSON.stringify(root).slice(1,-1)));
    assert.doesNotMatch(contents,/must-never|secret-password|never-store-this-value/);
    await writeFile(resolve(destination,file),contents);
  }
  await writeFile(resolve(destination,"examples.json"),JSON.stringify(examples));
} finally {
  await rm(root,{recursive:true,force:true});
}
