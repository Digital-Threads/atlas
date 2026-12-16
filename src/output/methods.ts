import { createHash } from "node:crypto";
import { lstat, open, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ArchitectureGraph } from "../core/types.js";
import type { RequestIndex } from "../core/request-flow.js";

const prefix = "document.currentScript.atlasMethods=";
const generated = /^method-data\.[a-f0-9]{32}\.js$/;

export function previewFiles(workspace: ArchitectureGraph["workspace"]) {
  if (!workspace) return undefined;
  return Object.fromEntries(workspace.projects.filter(p => p.available).map(({id}) => {
    const key = createHash("sha256").update(id).digest("hex").slice(0,32);
    return [id, "method-data." + key + ".js"];
  }));
}

export async function writePreviews(viewer: string, graph: ArchitectureGraph, index: RequestIndex,
  files: Record<string,string> | undefined) {
  const fallback: Record<string,string> = Object.create(null);
  const byProject = new Map<string,Record<string,string>>();
  for (const id of Object.keys(files ?? {})) byProject.set(id, Object.create(null));
  for (const node of graph.nodes) {
    if ((node.type !== "method" && node.type !== "function") || typeof node.metadata?.sourcePreview !== "string") continue;
    // Workspace routes already carry the code needed by the step inspector.
    if (files && index.methods[node.id]) continue;
    const previews = byProject.get(String(node.metadata.projectId)) ?? fallback;
    previews[node.id] = node.metadata.sourcePreview;
  }
  const save = (name: string, start: string, previews: Record<string,string>, project?: string) => {
    const data = JSON.stringify({revision:index.snapshot, project, previews}).replaceAll("<", "\\u003c");
    return writeFile(resolve(viewer,name), start + data + ";\n");
  };
  await save("method-data.js","window.__ATLAS_METHODS__=",fallback);
  for (const [id,name] of Object.entries(files ?? {})) await save(name,prefix,byProject.get(id)!,id);
}

async function matches(path:string, start:string, checkEnd=false) {
  const info = await lstat(path);
  if (!info.isFile()) return false;
  const handle = await open(path,"r");
  try {
    const header = Buffer.alloc(Buffer.byteLength(start));
    await handle.read(header);
    if (header.toString() !== start) return false;
    if (!checkEnd) return true;
    const tail = Buffer.alloc(4);
    await handle.read(tail,0,tail.length,info.size-tail.length);
    return tail.toString() === "}};\n";
  } finally { await handle.close(); }
}

export async function hasProjectPreviews(viewer:string, workspace:ArchitectureGraph["workspace"]) {
  for (const [project,file] of Object.entries(previewFiles(workspace) ?? {})) {
    const identity = JSON.stringify({revision:workspace?.revision,project}).slice(0,-1);
    const start = prefix + identity + ',"previews":{';
    if (!await matches(resolve(viewer,file),start,true).catch(()=>false)) return false;
  }
  return true;
}

// A shared --output may contain unrelated files. Only retire Atlas scripts
// with both the reserved name and the writer signature, never a symlink.
export async function retiredPreviews(viewer: string, next: string[]) {
  const retired: string[] = [];
  for (const file of await readdir(viewer)) {
    if (!generated.test(file)) continue;
    const path = resolve(viewer,file);
    if (await matches(path,prefix)) {
      if (!next.includes(file)) retired.push("viewer/" + file);
    } else if (next.includes(file) && (await lstat(path)).size > 0) {
      throw new Error("Refusing to overwrite an unrelated file at viewer/" + file);
    }
  }
  return retired;
}
