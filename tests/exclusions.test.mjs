import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { scanProject, scanWorkspace } from "../dist/index.js";
import { combined } from "./fixtures/combined.mjs";
import { writeSources } from "./fixtures/scan-source.mjs";

const invoke = (...args) => spawnSync(process.execPath, [resolve("dist/cli/index.js"), "scan", ...args], { encoding:"utf8" });

test("CLI omits excluded inputs, env values, commands, build args, probes and YAML excerpts", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "atlas private "));
  const marker = "PRIVATE_SENTINEL_365";
  const output = "custom output";
  await writeSources(root, {
    "package.json": JSON.stringify({name:"fixture",scripts:{start:"TOKEN="+marker+" node index.js"},
      dependencies:{"@nestjs/core":"11","@nestjs/common":"11",private:"https://user:"+marker+"@example.invalid"}}),
    ".env": "USER_NAME=" + marker,
    ".env.example": "# " + marker + "\nPUBLIC_URL=" + marker,
    ".gitignore": "gitignored.ts",
    "gitignored.ts": marker, "private/key.ts": marker, "src/sensitive.mock.ts": marker,
    "src/[id].ts": "export const id = 1;",
    "Dockerfile": "FROM node\nCMD echo " + marker,
    "compose.yml": "services:\n  api:\n    image: node\n    command: " + marker +
      "\n    build:\n      args: { TOKEN: " + marker + " }\n    healthcheck:\n      test: " + marker,
    "k8s/api.yaml": "kind: Deployment\nmetadata: { name: api }\nspec:\n  template:\n    spec:\n      containers:\n" +
      "        - name: api\n          command: [" + marker + "]\n          args: [" + marker +
      "]\n          readinessProbe: { exec: { command: [" + marker + "] } }",
    "k8s/invalid.yaml": "invalid: [" + marker + "\ninvalid: [",
  });
  const args = ["--path",root,"--output",output,"--debug","--ignore","private/","--ignore","**/*.mock.ts"];
  const result = invoke(...args,"--no-cache");
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/source excerpts/);
  assert.match(result.stdout + result.stderr,/Could not parse YAML/);
  assert.ok(!(result.stdout + result.stderr).includes(marker));
  const base = resolve(root,output);
  for (const file of await readdir(base,{recursive:true,withFileTypes:true})) {
    if (!file.isFile()) continue;
    const content = await readFile(resolve(file.parentPath,file.name),"utf8");
    assert.ok(!content.includes(marker),file.name);
    assert.doesNotMatch(content,/sensitive\.mock\.ts|private\/key\.ts|gitignored\.ts/);
  }
  const options = {projectPath:root,outputPath:output,ignore:["**/*.mock.ts","private/"]};
  const warm = await scanProject(options);
  assert.equal(warm.metadata.cacheHit,true);
  assert.ok(warm.graph.nodes.some(n=>n.id==="file:src/[id].ts"));
  const unfiltered = await scanProject({...options,ignore:[]});
  assert.equal(unfiltered.metadata.cacheHit,false);
  assert.ok(unfiltered.graph.nodes.some(n=>n.id==="file:private/key.ts"));
  const filtered = await scanProject(options);
  assert.equal(filtered.metadata.cacheHit,false);
  assert.ok(!JSON.stringify(filtered.graph).includes("private/key.ts"));
  await assert.rejects(scanProject({...options,ignore:["!gitignored.ts"]}),/Negation/);
});

test("member-relative ignores invalidate the combined snapshot and installed contract evidence", async () => {
  const { dir,workspace }=await combined();
  await writeFile(resolve(dir,"gateway","private.ts"),"export const hidden = 1");
  const options={workspace,outputPath:"shared view"};
  const all=await scanWorkspace(options);
  assert.ok(all.graph.nodes.some(n=>n.id==="gateway::file:private.ts"));
  const ignore=["/private.ts","*.proto","package.json"];
  const run=invoke("--workspace",workspace,"--output",options.outputPath,...ignore.flatMap(item=>["--ignore",item]));
  assert.equal(run.status,0,run.stderr);
  const filtered=await scanWorkspace({...options,ignore});
  assert.equal(filtered.metadata.cacheHit,true);
  assert.notEqual(filtered.graph.workspace.revision,all.graph.workspace.revision);
  assert.ok(filtered.graph.workspace.projects.every(p=>!p.version));
  assert.ok(!filtered.graph.nodes.some(n=>n.file?.endsWith(".proto") || n.file?.endsWith("/private.ts")));
  assert.ok(!filtered.graph.workspace.links.some(l=>l.protocol==="grpc" && l.status==="linked"));
  assert.ok((await scanWorkspace(options)).graph.nodes.some(n=>n.id==="gateway::file:private.ts"));
});
