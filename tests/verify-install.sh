#!/usr/bin/env bash
# GitHub's bash shell is available on Linux, macOS and Windows (Git Bash).
set -euo pipefail
archive="${RUNNER_TEMP:?}/atlas.tgz"
node --input-type=module - "$archive" <<'NODE'
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const digest = createHash("sha256").update(readFileSync(process.argv[2])).digest("hex");
assert.equal(digest,process.env.PACKAGE_SHA256,"Atlas package checksum mismatch");
console.log(process.platform, process.version, process.env.GITHUB_SHA, digest);
NODE

# The parent owns the install even when npm, Playwright or a pipe fails.
node tests/with-test-dir.mjs bash -euo pipefail <<'BASH'
archive="${RUNNER_TEMP:?}/atlas.tgz"
prefix="${ATLAS_TEST_DIR:?}"
major="$(node -p 'process.versions.node.split(".")[0]')"
mkdir -p outputs/browser
npm install --prefix "$prefix" --no-audit --no-fund --ignore-scripts "$archive"
node tests/package-smoke.mjs "$prefix" 2>&1 | tee "outputs/browser/package-node-$major.log"
if [[ "${RUNNER_OS:-}" == Linux && "$major" == 22 ]]; then
  node tests/website-browser.mjs "$prefix" 2>&1 | tee outputs/browser/site.log
fi
BASH
