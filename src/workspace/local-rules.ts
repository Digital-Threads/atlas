import { lstat,readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { WorkspaceSnapshot } from "../core/types.js";
import { manifest } from "./check.js";
import type { Candidate } from "./discover.js";

export const rulesFile=".atlas/links.json";
export async function readRules(root:string) {
  const path=resolve(root,rulesFile);
  const stat=await lstat(resolve(root,".atlas")).catch((error:NodeJS.ErrnoException)=>{
    if (error.code!=="ENOENT") throw error;
  });
  if (!stat?.isDirectory()) return;
  const info=await lstat(path).catch((error:NodeJS.ErrnoException)=>{
    if (error.code!=="ENOENT") throw error;
  });
  if (!info) return;
  const raw=info.isFile() && info.size<=1024*1024 ? await readFile(path,"utf8") : "";
  let input:unknown;
  try { input=JSON.parse(raw); } catch { throw new Error("Invalid local rules in "+rulesFile); }
  const parsed=manifest.safeParse(input);
  if (!parsed.success) throw new Error("Invalid local rules in "+rulesFile);
  return parsed.data;
}

// Discovery is authoritative. A saved rule can neither add roots nor redirect
// a client to a namesake selected from a different folder.
export async function selectedRules(root:string,projects:Candidate[]) {
  const saved=await readRules(root);
  if (!saved) return;
  const selected=new Map(projects.map(p=>[p.id,p.path]));
  const ids=new Set(saved.projects.filter(p=>selected.get(p.id)===p.path).map(p=>p.id));
  // Keep the location of a skipped rule without disclosing unselected paths.
  const ignored:NonNullable<NonNullable<WorkspaceSnapshot["localRules"]>["ignored"]>=[];
  function include(kind:"bindings"|"channels",index:number,...refs:(string|undefined)[]) {
    const missing=refs.map(ref=>ref?.split("/")[0]).find(id=>id && !ids.has(id));
    if (!missing) return true;
    ignored.push({kind,number:index+1,reason:selected.has(missing) ? "moved" : "unselected"});
    return false;
  }
  const bindings=saved.bindings.filter((b,i)=>include("bindings",i,b.from,b.target,b.definitions));
  const channels=saved.channels.filter((c,i)=>include("channels",i,c.from,c.outbox?.from,...c.subscribers.map(s=>s.target)));
  const declarations=new Map(saved.projects.filter(p=>ids.has(p.id)).map(p=>[p.id,p.grpcDeclarations]));
  return {environment:saved.environment,bindings,channels,declarations,
    skipped:ignored.length, ignored:ignored.length ? ignored : undefined};
}
