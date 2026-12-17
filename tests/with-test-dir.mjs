import { spawnSync } from "node:child_process";
import { testDirectory } from "./temp.mjs";

// Keep the owner alive until the command finishes. The child never needs
// to know how to clean up, including when it is a locally installed CLI.
const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("Pass a command to run in a temporary test environment");
const result = spawnSync(command, args, {
  env: { ...process.env, ATLAS_TEST_DIR: testDirectory("run-") },
  stdio: "inherit",
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
