import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";

const linux = { skip: process.platform !== "linux" };

async function viewer(folder = "project & tools") {
  const bin = await mkdtemp(resolve(tmpdir(), "atlas-open-"));
  const path = resolve(bin, folder);
  const file = resolve(path, ".atlas/viewer/index.html");
  await mkdir(resolve(path, ".atlas/viewer"), { recursive: true });
  await writeFile(file, "<title>Viewer</title>");
  const capture = resolve(bin, "opened.txt");
  const env = { ...process.env, PATH: bin, WSL_DISTRO_NAME: "Ubuntu", CAPTURE: capture };
  const command = (name, script) => writeFile(resolve(bin, name), "#!/bin/sh\n" + script + "\n", {mode: 0o755});
  const run = (...args) => spawnSync(process.execPath, args, {env, encoding:"utf8", timeout:10000});
  const open = () => run(resolve("dist/cli/index.js"), "open", "--path", path);
  return { file, open, capture, command, run };
}

const record = 'test "$#" = 1 || exit 2\nprintf "%s" "$1" > "$CAPTURE"';

test("WSL opens a static report with wslview when xdg-open is absent", linux, async () => {
  const { file, open, capture, command } = await viewer("Мой проект & tools");
  await command("wslview", record);
  const result = open();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(capture, "utf8"), file);
  assert.ok(result.stdout.includes("Opened " + file), JSON.stringify([result.stdout, result.stderr]));
});

test("WSL handles an immediate xdg-open failure and passes through the server URL", linux, async () => {
  const { command, capture, run } = await viewer();
  await command("xdg-open", "exit 3");
  await command("wslview", record);
  const url = "http://localhost:4399";
  const result = run("--input-type=module", "-e",
    'import {openBrowser} from "./dist/index.js"; await openBrowser(process.argv[1]);', url);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(capture, "utf8"), url);
});

test("WSL converts paths for Explorer without shell interpolation", linux, async () => {
  const { file, command, capture, open } = await viewer("cost $5 & (copy)");
  const windows = String.raw`\\wsl.localhost\Ubuntu\cost $5 & (copy)\index.html`;
  await command("wslview", 'printf "unexpected" > "$CAPTURE"');
  await command("wslpath", 'test "$1" = -w || exit 1\nprintf "%s" "$2" > "$CAPTURE.path"\nprintf "%s\\n" \'' + windows + '\'');
  await command("explorer.exe", record);
  const result = open();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(capture + ".path", "utf8"), file);
  for (let i = 0; i < 40 && !await readFile(capture,"utf8").catch(()=>""); ++i) await pause(25);
  assert.equal(await readFile(capture, "utf8"), windows);
});

test("without an opener the CLI prints the manual path and server option", linux, async () => {
  const { file, open } = await viewer();
  const result = open();
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes(file), JSON.stringify([result.stdout, result.stderr]));
  assert.match(result.stderr, /atlas serve/);
  assert.doesNotMatch(result.stderr, /ENOENT/);
  assert.doesNotMatch(result.stdout, /Opened/);
});
