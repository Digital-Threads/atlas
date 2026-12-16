import { lstat,readFile } from "node:fs/promises";
import { resolve } from "node:path";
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
  const include=(ref?:string)=>!ref || ids.has(ref.split("/")[0]);
  const bindings=saved.bindings.filter(b=>include(b.from)&&include(b.target)&&include(b.definitions));
  const channels=saved.channels.filter(c=>include(c.from)&&include(c.outbox?.from)&&c.subscribers.every(s=>include(s.target)));
  const declarations=new Map(saved.projects.filter(p=>ids.has(p.id)).map(p=>[p.id,p.grpcDeclarations]));
  return {environment:saved.environment,bindings,channels,declarations,
    skipped:saved.bindings.length-bindings.length+saved.channels.length-channels.length};
}
