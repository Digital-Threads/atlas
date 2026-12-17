import { ATLAS_VERSION } from "../version.js";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import type {ArchitectureGraph, ScanMetadata, WorkspaceLink, WorkspaceSnapshot} from "../core/types.js";
import type {WorkspaceCheck} from "./check.js";
import type {ClientSchemas} from "./installed.js";

const digest=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");

// Changes to workspace resolution rules must invalidate old matches even when every local graph is reusable.
const format=22;

export async function previousSnapshot(output:string,root:string,id:string) {
  try {
    const metadata:ScanMetadata=JSON.parse(await readFile(resolve(output,"metadata.json"),"utf8"));
    if (metadata.version!==ATLAS_VERSION || metadata.projectRoot!==root || !metadata.linkInputs || metadata.workspaceCacheVersion!==format) return;
    const graph:ArchitectureGraph=JSON.parse(await readFile(resolve(output,"graph.json"),"utf8"));
    if (graph.formatVersion!==1 || graph.workspace?.id!==id || graph.workspace.revision!==metadata.inputFingerprint ||
        graph.project.root!==root || !Array.isArray(graph.workspace.links) || !Array.isArray(graph.nodes) ||
        !Array.isArray(graph.edges) || graph.stats.totalNodes!==graph.nodes.length || graph.stats.totalEdges!==graph.edges.length) return;
    return {metadata,graph};
  } catch {return;}
}

export function workspaceCache(
  snapshot:WorkspaceSnapshot, check:WorkspaceCheck, schemas:ClientSchemas, analysisVersion:number,
  previous:Awaited<ReturnType<typeof previousSnapshot>>,
) {
  const base=[format,ATLAS_VERSION,analysisVersion,snapshot.id,snapshot.environment];
  const clients=[...schemas].map(([id,s])=>({id,version:s.version,files:[...s.files],operations:s.operations}));
  const revision=digest([base,snapshot,check.bindings,check.channels,clients]);
  const links=new Map(previous?.graph.workspace?.links.map(l=>[l.id,l]));
  const linkInputs:Record<string,string>={};
  const signatures=new Map<string,string>();
  let reusedLinks=0;

  function signature(source:string,client:string,channel?:WorkspaceCheck["channels"][number]) {
    const key=JSON.stringify([source,client,channel?.from,channel?.topic]);
    const known=signatures.get(key);
    if (known) return known;
    const dependencies=new Set([source]);
    const include=(ref?:string)=>{ if(ref) dependencies.add(ref.split("/")[0]); };
    const bindings=check.bindings.filter(b=>b.from.startsWith(source+"/") && b.client===client);
    if (channel) {
      for(const sub of channel.subscribers) include(sub.target);
      include(channel.outbox?.from);
    } else for (const binding of bindings) {
      include(binding.target);
      include(binding.definitions);
      // Without an explicit definitions root a new member may introduce an ambiguous declaration.
      if (binding.protocol==="grpc" && !binding.definitions) for(const p of snapshot.projects) include(p.id);
    }
    const packages=snapshot.packages.filter(p=>dependencies.has(p.consumer));
    for (const pkg of packages) include(pkg.provider);
    const value=digest([base,channel ? check.channels.filter(c=>c.topic===channel.topic) : bindings,snapshot.projects.filter(p=>dependencies.has(p.id)),
      packages,clients.filter(c=>dependencies.has(c.id.split("/")[0]))]);
    signatures.set(key,value);
    return value;
  }

  function take(link:WorkspaceLink,channel?:WorkspaceCheck["channels"][number]) {
    const value=signature(link.source,link.client,channel);
    linkInputs[link.id]=value;
    const previousLink=links.get(link.id);
    if (!previousLink || previousLink.automatic || previousLink.review?.factories || previous?.metadata.linkInputs?.[link.id]!==value ||
        previousLink.contract?.comparison==="client_only") return;
    reusedLinks++;
    const result={...previousLink};
    // Observations belong to the complete revision and must never travel to a different one.
    delete result.observations;
    return result;
  }
  return {revision,take,metadata:()=>({linkInputs,workspaceCacheVersion:format,reusedLinks})};
}

export type WorkspaceCache=ReturnType<typeof workspaceCache>;
