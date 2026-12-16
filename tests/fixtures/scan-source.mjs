import { mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { scanProject } from "../../dist/index.js";

export async function writeSources(root, files) {
  const pkg = JSON.stringify({ name: "atlas-example", dependencies: { "@nestjs/common": "11", "@nestjs/core": "11" } });
  for (const [name, source] of Object.entries({ "package.json": pkg, ...files })) {
    const file = resolve(root, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, source);
  }
}

export async function scanSource(files) {
  const projectPath = await mkdtemp(resolve(tmpdir(), "atlas-sources-"));
  await writeSources(projectPath, files);
  return scanProject({ projectPath });
}
