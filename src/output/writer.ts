import { catalogEdgeId } from "../core/catalog-id.js";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { hasProjectPreviews, previewFiles, writePreviews } from "./methods.js";
import { linkOrCopy, publish } from "./publish.js";
import { access, copyFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ArchitectureGraph, ArchitectureRisk, ScanMetadata } from "../core/types.js";
import { buildRequestIndex, requestFlow } from "../core/request-flow.js";
import { buildCatalog } from "../core/impact.js";
import { generateReport } from "./report.js";

// The combined workspace owns the report and viewer. Member directories
// need only the three inputs consumed by loadCachedAnalysis on the next scan.
export async function writeMemberCache(
  outputPath: string, graph: ArchitectureGraph, metadata: ScanMetadata, risks: ArchitectureRisk[],
) {
  await publish(outputPath, async stage => {
    await writeFile(resolve(stage, "graph.json"), JSON.stringify(graph));
    await writeFile(resolve(stage, "risks.json"), JSON.stringify(risks));
    await writeFile(resolve(stage, "metadata.json"), JSON.stringify(metadata));
  });
}

export async function writeOutputs(
  outputPath: string,
  graph: ArchitectureGraph,
  metadata: ScanMetadata,
  risks: ArchitectureRisk[],
  verify?: () => Promise<void>,
): Promise<void> {
  const graphJson = JSON.stringify(graph, null, 2) + "\n";
  await publish(outputPath,async stage => {
    const viewer = resolve(stage,"viewer");
    await mkdir(viewer);
    await writeFile(resolve(stage, "graph.json"),graphJson);
    await writeFile(resolve(stage, "metadata.json"),JSON.stringify(metadata,null,2) + "\n");
    await writeFile(resolve(stage, "risks.json"),JSON.stringify(risks,null,2) + "\n");
    await writeFile(resolve(stage, "report.md"),generateReport(graph,risks));
    await linkOrCopy(resolve(stage,"graph.json"),resolve(viewer,"graph.json"));
    await writeViewer(viewer, graph);
    await verify?.();
  });
}

export async function hasViewerFiles(output: string, workspace?: ArchitectureGraph["workspace"]): Promise<boolean> {
  const files = [...Object.keys(await viewerFiles()), "flow-data.js", "catalog-data.js", "method-data.js", "graph.json"];
  const checks = await Promise.all(files.map(name => stat(resolve(output, "viewer", name))
    .then(s => s.isFile() && (name === "theme.local.css" || s.size > 0), () => false)));
  return checks.every(Boolean) && await hasProjectPreviews(resolve(output,"viewer"),workspace) &&
    await stat(resolve(output,"report.md")).then(s=>s.isFile() && s.size > 0,()=>false);
}

async function viewerFiles() {
  const assets = await findViewerAssets();
  const compiled = resolve(assets, "../../dist/viewer");
  return {
    "index.html": resolve(assets, "flow.html"),
    "flow.html": resolve(assets, "flow.html"),
    "system.html": resolve(assets, "flow.html"),
    "theme.css": resolve(assets, "theme.css"),
    "theme.local.css": resolve(assets, "theme.local.css"),
    "flow.css": resolve(compiled, "flow.css"),
    "THIRD-PARTY.txt": resolve(compiled, "THIRD-PARTY.txt"),
    "flow.js": resolve(compiled, "flow.js"),
  };
}

async function writeViewer(viewer: string, graph: ArchitectureGraph) {
  const files = await viewerFiles();
  const index = buildRequestIndex(graph);
  const data = JSON.stringify(index).replaceAll("<", "\\u003c");
  const objects = buildCatalog(graph);
  objects.previewFiles = previewFiles(graph.workspace);
  if (graph.workspace?.links.length) {
    const owners: NonNullable<typeof objects.owners> = Object.create(null);
    for (const route of index.routes) {
      const seen = new Set<string>();
      for (const [step,action] of requestFlow(index, route.id).steps.entries()) {
        for (const id of action.remote ? [action.remote.id] : action.subscriptions ?? []) {
          if (seen.has(id)) continue;
          seen.add(id);
          (owners[id] ??= []).push({id:route.id,label:route.label,step});
        }
      }
    }
    objects.owners = owners;
  }
  const catalog = JSON.stringify(objects).replaceAll("<", "\\u003c");
  // Keep the plain projection readable by older tools. Overwrite any previous
  // compact copy even if the new export has shrunk below the threshold.
  const packed=catalog.length>=4*1024*1024;
  // Intern repeated endpoints only in the compressed representation.
  // Keep all edge IDs and the portable, uncompressed catalog unchanged.
  function indexedCatalog() {
    const positions=new Map(objects.nodes.map((node,i)=>[node.id,i]));
    const baseId=catalogEdgeId(objects.nodes);
    const edges=objects.edges.map(edge=>{
      const from=positions.get(edge.from);
      const to=positions.get(edge.to);
      if (from===undefined || to===undefined) return edge;
      const base=baseId(from,to,edge.type);
      const id=base && edge.id===base ? 0 : base && edge.id===base+edge.type ? 1 : edge.id;
      return {...edge,from,to,id};
    });
    return JSON.stringify({...objects,edges,indexedEndpoints:true});
  }
  const compact=packed ? 'document.currentScript.packed="'+gzipSync(indexedCatalog(),{level:3}).toString("base64")+'";\n' :
    "/* Small catalog. Use catalog-data.js. */\n";
  const writes = await Promise.allSettled([
    writeFile(resolve(viewer,"catalog-fast.js"),compact),
    writePreviews(viewer,graph,index,objects.previewFiles),
    writeFile(resolve(viewer, "catalog-data.js"), "window.__ATLAS_CATALOG__=JSON.parse(" + JSON.stringify(catalog) + ");\n"),
    writeFile(resolve(viewer, "flow-data.js"), "window.__ATLAS_FLOW__=" + data + ";\n"),
    ...Object.entries(files).map(async ([name, source]) => {
      const target = resolve(viewer, name);
      if (name.endsWith(".html")) {
        const system=name!=="flow.html";
        const html=await readFile(source,"utf8");
        const body="<body"+(system ? ' data-view="system"' : "")+(packed ? " data-fast-catalog" : "")+">";
        return writeFile(target,(system ? html.replaceAll("Request explorer","System overview") : html).replace("<body>",body));
      }
      return copyFile(source, target);
    }),
  ]);
  for (const task of writes) if (task.status === "rejected") throw task.reason;
}

export async function getViewerFingerprint(): Promise<string> {
  const hash = createHash("sha256").update("shared-graph-v1");
  for (const [file, path] of Object.entries(await viewerFiles())) {
    hash.update(file);
    hash.update(await readFile(path));
  }
  return hash.digest("hex");
}

async function findViewerAssets(): Promise<string> {
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(moduleDir, "../assets/viewer"),
    resolve(moduleDir, "../../assets/viewer"),
    resolve(process.cwd(), "assets/viewer"),
  ];
  for (const candidate of candidates) {
    try {
      await access(resolve(candidate, "flow.html"));
      return candidate;
    } catch {
      // Try the next source or packaged asset location.
    }
  }
  throw new Error("Atlas viewer assets are missing from the installed package.");
}
