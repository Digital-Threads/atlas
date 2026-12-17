// Test projects contain copies of source code and complete offline viewers.
// Keep them under one private directory per process, outside the checkout.
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const scope = createHash("sha256").update(JSON.stringify([
  import.meta.url, hostname(), process.getuid?.(),
])).digest("hex").slice(0, 12);
const prefix = "atlas-tests-" + scope + "-";
const marker = ".atlas-test-owner";
let root;

function remove(directory) {
  rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

// SIGKILL and power loss bypass exit hooks. Only reap marked directories
// from this checkout when the OS confirms the owner process is gone.
function reap(parent) {
  for (const name of readdirSync(parent)) {
    if (!name.startsWith(prefix)) continue;
    const match = /^([1-9]\d{0,9})-[a-zA-Z0-9]{6}$/.exec(name.slice(prefix.length));
    if (!match) continue;
    const dir = join(parent, name);
    try {
      const info = lstatSync(dir);
      if (!info.isDirectory() || (process.getuid && info.uid !== process.getuid())) continue;
      const file = join(dir, marker);
      const stamp = lstatSync(file);
      if (!stamp.isFile() || stamp.size !== name.length || readFileSync(file, "utf8") !== name) continue;
      try { process.kill(Number(match[1]), 0); }
      catch (error) { if (error.code === "ESRCH") remove(dir); }
    } catch (error) {
      if (error.code !== "ENOENT") console.warn("Atlas test cleanup skipped", dir, error.code);
    }
  }
}

function allocate() {
  const parent = resolve(tmpdir());
  reap(parent);
  const directory = mkdtempSync(join(parent, prefix + process.pid + "-"));
  process.once("exit", () => {
    try { remove(directory); }
    catch (error) {
      console.error("Atlas could not remove its test directory", directory, error.code);
      process.exitCode = 1;
    }
  });
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
    process.once(signal, () => process.exit(code));
  }
  writeFileSync(join(directory, marker), basename(directory), { flag: "wx", mode: 0o600 });
  return directory;
}

export function testDirectory(label) {
  if (!/^[A-Za-z0-9 -]+$/.test(label)) throw new Error("Expected a test directory label");
  root ??= allocate();
  return mkdtempSync(join(root, label));
}
