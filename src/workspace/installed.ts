import {createHash} from "node:crypto";
import type { Excluded } from "../scanner/exclusions.js";
import { lstat, readFile, readlink } from "node:fs/promises";
import { resolve, toNamespacedPath } from "node:path";
import { GraphBuilder } from "../core/graph.js";
import type { GraphNode } from "../core/types.js";
import { parseProto } from "../adapters/proto.js";
import type { WorkspaceCheck } from "./check.js";

// Only inspect a named dependency under the client root. Never follow package links,
// traverse a package tree or execute a package entrypoint.
async function readLocal(root:string, parts:string[]) {
  let path=root;
  for (const [index,part] of parts.entries()) {
    if (!part || part==="." || part===".." || /[\\/:]/.test(part)) return;
    path=resolve(path,part);
    const stat=await lstat(path).catch(()=>undefined);
    if (!stat || (index===parts.length-1 ? !stat.isFile() || stat.size>1024*1024 : !stat.isDirectory())) return;
  }
  return readFile(path,"utf8").catch(()=>undefined);
}

export async function installedPackage(root:string, name:string, excluded: Excluded) {
  if (!/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name)) return;
  const prefix=["node_modules",...name.split("/")];
  const read = (file: string) => excluded([...prefix, file].join("/")) ? Promise.resolve(undefined) : readLocal(root, [...prefix, ...file.split("/")]);
  const content=await read("package.json");
  if (!content) return;
  try {
    const pkg=JSON.parse(content);
    if (pkg.name!==name || typeof pkg.version!=="string" || !/^[\w.+-]+$/.test(pkg.version)) return;
    return {version:pkg.version as string, exports:pkg.exports as unknown, main:typeof pkg.main==='string' ? pkg.main : undefined, read};
  } catch { return; }
}

type Installed = { version:string; operations:GraphNode[]; files:Set<string> };
export type ClientSchemas = Map<string,Installed>;

export async function readClientSchemas(builder:GraphBuilder, check:WorkspaceCheck, excluded: Excluded,
  discover: {consumer:string;provider:string}[] = []) {
  const schemas:ClientSchemas=new Map();
  for (const binding of [...check.bindings,...discover.map(row=>({
    protocol:"grpc",definitions:row.provider,from:row.consumer
  }))]) {
    if (binding.protocol!=="grpc" || !binding.definitions) continue;
    const source=binding.from.split("/")[0];
    const key=source+"/"+binding.definitions;
    if (schemas.has(key)) continue;
    const project=check.projects.find(p=>p.id===source);
    const pkg=builder.nodes.get(binding.definitions+"::project:root");
    if (!project?.available || !pkg) continue;
    const name=pkg.name ?? pkg.label;
    const installed=await installedPackage(project.root,name,excluded);
    if (!installed) continue;
    const local=new GraphBuilder();
    const files=new Set<string>();
    const digests=new Map<string,string>();
    for (const n of builder.nodes.values()) {
      if (n.type!=="file" || n.metadata?.projectId!==binding.definitions || !n.file?.endsWith(".proto")) continue;
      const path=n.file.slice(binding.definitions.length+1);
      const contents=await installed.read(path);
      if (contents===undefined) continue;
      files.add(n.file);
      const file=source+"/node_modules/"+name+"/"+path;
      parseProto(local,file,contents);
      digests.set(file,createHash("sha256").update(contents).digest("hex"));
    }
    const operations=[...local.nodes.values()].filter(n=>n.type==="rpc_contract");
    for(const op of operations)if(op.file)op.metadata!.protoDigest=digests.get(op.file);
    schemas.set(key,{version:installed.version,operations,files});
  }
  return schemas;
}

// A linked development dependency may point at another selected member.
// Compare the link text only. Source reads still use that member's file list.
export async function pointsToMember(root:string,name:string,target:string,excluded:Excluded,selectedRoot?:string){
  if(!/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name))return false;
  const parts=["node_modules",...name.split("/")];
  if(excluded(parts.join("/")+"/package.json"))return false;
  let path=root;
  for(const directory of parts.slice(0,-1)){
    path=resolve(path,directory);
    if(!(await lstat(path).catch(()=>undefined))?.isDirectory())return false;
  }
  const link=await readlink(resolve(path,parts.at(-1)!)).catch(()=>undefined);
  if(!link)return false;
  // Compare only known paths. Never resolve a package symlink via the filesystem.
  const destination=toNamespacedPath(resolve(path,link));
  return destination===toNamespacedPath(target) ||
    (selectedRoot!==undefined && destination===toNamespacedPath(selectedRoot));
}
