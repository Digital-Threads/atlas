import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { testDirectory } from "./temp.mjs";

test("fixture generators and scripts use the managed temporary directory", () => {
  for (const folder of ["tests", "scripts"]) {
    for (const path of readdirSync(folder, {recursive:true})) {
      if (!/\.(mjs|sh)$/.test(path) || (folder === "tests" && ["temp.mjs","temp.test.mjs"].includes(path))) continue;
      const file = join(folder, path);
      assert.doesNotMatch(readFileSync(file, "utf8"), /\b(?:mkdtemp(?:Sync)?|mktemp)\b/,
        file + " must use testDirectory() or with-test-dir.mjs");
    }
  }
});

function run(parent, action) {
  const script = `
    import { testDirectory } from "./tests/temp.mjs";
    import { writeFileSync } from "node:fs";
    const dir = testDirectory("fixture with spaces ");
    writeFileSync(dir + "/graph.json", "test");
    writeFileSync(1, dir);
    ${action}
  `;
  return spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    env: { ...process.env, TMPDIR: parent, TMP: parent, TEMP: parent }, encoding: "utf8", timeout: 10000,
  });
}

test("test directories are removed after success, failure and interruption", () => {
  const parent = testDirectory("test parent ");
  const actions = [["", 0], ['throw new Error("intentional")', 1], ["process.exit(7)", 7]];
  if (process.platform !== "win32") actions.push(['process.kill(process.pid,"SIGTERM"); setInterval(()=>{},500)', 143]);
  for (const [action, expected] of actions) {
    const child = run(parent, action);
    assert.equal(child.status, expected, child.stderr);
    assert.ok(child.stdout.includes("fixture with spaces "));
    assert.deepEqual(readdirSync(parent), []);
  }
});

test("a later run recovers a killed owner and leaves live, unrelated and linked paths alone", () => {
  const parent = testDirectory("recovery-");
  const child = run(parent, 'process.kill(process.pid, "SIGKILL")');
  const orphan = dirname(child.stdout);
  assert.ok(existsSync(join(child.stdout, "graph.json")), child.stderr);
  const create = (pid, suffix, marked) => {
    const name = basename(orphan).replace(/\d+-\w{6}$/, pid + "-" + suffix);
    const dir = join(parent, name);
    mkdirSync(dir);
    if (marked) writeFileSync(join(dir, ".atlas-test-owner"), name);
    return dir;
  };
  const live = create(process.pid, "123abc", true);
  const unmarked = create(child.pid, "abc123", false);
  const sentinel = join(unmarked, "keep.txt");
  writeFileSync(sentinel, "keep");
  symlinkSync(unmarked, join(orphan, "linked"), "junction");
  const second = run(parent, "");
  assert.equal(second.status, 0, second.stderr);
  assert.equal(existsSync(orphan), false);
  assert.ok(existsSync(sentinel));
  assert.ok(existsSync(live));
});
