import { mkdtemp, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { roots } from "./workspace.mjs";
import { writeSources } from "./scan-source.mjs";

export async function combined(path) {
  const dir = path ?? await mkdtemp(resolve(tmpdir(), "atlas-combined-"));
  for (const [id, files] of Object.entries(roots)) await writeSources(resolve(dir, id), files);
  const manifest = {
    version: 1, id: "shop", environment: "local",
    projects: Object.keys(roots).map(id => ({ id, path: "./" + id, optional: id === "catalog",
      role: id === "contract" ? "contracts" : "service" })),
    bindings: [
      { from: "gateway/main", client: "client", protocol: "grpc", target: "catalog/main", contract: "shop.v1.Catalog", definitions: "contract" },
      { from: "gateway/main", client: "cms.invalid", protocol: "http", target: "cms/main" },
      { from: "cms/main", client: "gateway.invalid", protocol: "http", target: "gateway/main" },
    ],
  };
  const workspace = resolve(dir, "atlas.workspace.yaml");
  await writeFile(workspace, JSON.stringify(manifest, null, 2));
  return { dir, workspace, manifest };
}
