import { testDirectory } from "./temp.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, readdir, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import { checkWorkspace } from "../dist/index.js";

async function fixture() {
  const dir = testDirectory("atlas workspace ");
  const manifest = resolve(dir, "config/workspace.yaml");
  for (const name of ["edge", "copy", "config"]) await mkdir(resolve(dir, name));
  for (const name of ["edge", "copy"]) await writeFile(resolve(dir, name, "package.json"),
    JSON.stringify({ name: "same-package", version: "1.0.0", scripts: { install: "exit 1" } }));
  await writeFile(resolve(dir, "edge/nest-cli.json"), JSON.stringify({ projects: {
    api: { type: "application" }, library: { type: "library" },
  } }));
  await mkdir(resolve(dir, "copy/src"));
  await writeFile(resolve(dir, "copy/src/main.ts"), "throw new Error('do not execute');");
  await writeFile(manifest, `version: 1
id: shop
environment: local
projects:
  - { id: edge, path: ../edge }
  - { id: parallel, path: ../copy }
  - { id: messages, path: ../missing, optional: true }
bindings:
  - { from: edge/api, client: CATALOG, protocol: grpc, target: parallel/main, contract: shop.Catalog }
  - { from: edge/api, client: CMS, protocol: http, external: cms }
  - { from: edge/api, client: CMS, environment: stage, protocol: http, target: messages/server }
`);
  return { dir, manifest };
}

test("workspace preview resolves paths from YAML, keeps copies distinct and requires no source scan", async () => {
  const { dir, manifest } = await fixture();
  const result = await checkWorkspace(manifest);
  assert.equal(result.status, "partial");
  assert.deepEqual(result.projects.map(p => p.id), ["edge", "parallel", "messages"]);
  assert.deepEqual(result.projects.map(p => p.applications), [["api"], ["main"], []]);
  // Windows may shorten TEMP to an 8.3 alias, and macOS can symlink /var.
  assert.equal(result.projects[0].root, await realpath(resolve(dir, "edge")));
  assert.equal(result.projects[1].root, await realpath(resolve(dir, "copy")));
  assert.equal(result.projects[1].version, "1.0.0");
  assert.equal(result.projects[2].available, false);
  assert.deepEqual(result.issues.map(i => i.code), ["optional-missing"]);
  assert.deepEqual(result.bindings.map(b => b.external ?? b.target), ["parallel/main", "cms"]);
  const cli = spawnSync(process.execPath, [resolve("dist/cli/index.js"), "workspace", "check", "--workspace", manifest, "--json"],
    { cwd: tmpdir(), encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout), result);
  for (const folder of ["", "config", "edge", "copy"]) assert.ok(!(await readdir(resolve(dir, folder))).includes(".atlas"));
});

test("duplicate identities, overlapping roots, conflicts and unlisted projects fail before discovery", async () => {
  const { dir, manifest } = await fixture();
  await symlink(resolve(dir, "edge"), resolve(dir, "alias"), "dir");
  await mkdir(resolve(dir, "edge/inner"));
  await writeFile(manifest, `version: 1
id: demo
environment: local
projects:
  - { id: first, path: ../edge }
  - { id: first, path: ../copy }
  - { id: alias, path: ../alias }
  - { id: inner, path: ../edge/inner }
  - { id: missing, path: ../unknown }
bindings:
  - { from: first/api, client: EDGE, protocol: http, external: cms }
  - { from: first/api, client: EDGE, protocol: http, target: unlisted/cms }
`);
  const cli = spawnSync(process.execPath, [resolve("dist/cli/index.js"), "workspace", "check", "--workspace", manifest, "--json"],
    { encoding: "utf8" });
  assert.equal(cli.status, 1);
  const result = JSON.parse(cli.stdout);
  assert.equal(result.status, "invalid");
  const codes = new Set(result.issues.map(i => i.code));
  for (const code of ["duplicate-id", "duplicate-root", "overlap", "required-missing", "binding-conflict", "unknown-project"]) {
    assert.ok(codes.has(code), code);
  }
  assert.ok(result.projects.every(p => !p.applications.length));
});

test("Nx apps use declared names, skip libraries and keep conventional entrypoints without descriptors", async () => {
  const { dir, manifest } = await fixture();
  for (const [name, type] of [["worker", "application"], ["shared", "library"], ["plain"]]) {
    const root = resolve(dir, "copy/apps", name);
    await mkdir(resolve(root, "src"), { recursive: true });
    if (type) await writeFile(resolve(root, "project.json"), JSON.stringify({ name: name + "-nx", projectType: type }));
    if (name !== "worker") await writeFile(resolve(root, "src/main.ts"), "throw new Error()");
  }
  await symlink(resolve(dir, "copy"), resolve(dir, "copy/apps/linked"), "dir");
  const result = await checkWorkspace(manifest);
  assert.deepEqual(result.projects[1].applications, ["main", "plain", "worker-nx"]);
});

test("invalid input cannot inject values into reports or make external and internal targets interchangeable", async () => {
  const { manifest } = await fixture();
  for (const text of ["broken: [SECRET_TEXT", `version: 1
id: demo
environment: local
projects: [{id: demo, path: ../edge}]
bindings:
  - {from: demo/api, client: CMS, protocol: http, target: demo/api, external: SECRET_TEXT}`,
  "version: 2\nid: demo\npassword: SECRET_TEXT"]) {
    await writeFile(manifest, text);
    const result = await checkWorkspace(manifest);
    assert.equal(result.status, "invalid");
    assert.ok(!JSON.stringify(result).includes("SECRET_TEXT"));
  }
});

test("metadata links outside a declared root are ignored and unknown app names remain unverified", async () => {
  const { dir, manifest } = await fixture();
  await mkdir(resolve(dir, "contracts"));
  await symlink(resolve(dir, "edge/package.json"), resolve(dir, "contracts/package.json"));
  await symlink(resolve(dir, "copy/src"), resolve(dir, "contracts/src"), "dir");
  await writeFile(manifest, `version: 1
id: demo
environment: local
projects: [{id: schema, role: contracts, path: ../contracts}, {id: edge, path: ../edge}]
bindings: [{from: edge/other, client: CMS, protocol: http, external: cms}]`);
  const result = await checkWorkspace(manifest);
  assert.equal(result.status, "partial");
  assert.equal(result.projects[0].version, undefined);
  assert.deepEqual(result.projects[0].applications, []);
  assert.ok(result.issues.some(i => i.code === "unverified-app"));
});
