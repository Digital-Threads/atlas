import {lstat,readFile,realpath} from "node:fs/promises";
import {resolve} from "node:path";
import {JSON_SCHEMA,load} from "js-yaml";
import type {GraphBuilder} from "../core/graph.js";
import type {SourceLocation,WorkspaceLink,WorkspaceSnapshot} from "../core/types.js";
import type {WorkspaceCheck} from "./check.js";

type Hint=NonNullable<NonNullable<WorkspaceLink["review"]>["deployment"]>;
type Assignment={site:SourceLocation;service?:string;app?:string};
const record=(v:unknown):v is Record<string,unknown>=>!!v && typeof v==="object" && !Array.isArray(v);

// Read only keys used by an unresolved client. A short DNS label can point
// to a project, but is not proof that a deployment actually sends traffic.
function service(value:unknown) {
  const values=record(value)?Object.values(value):[value];
  const labels=new Set(values.map(v=>{
    const m=typeof v==="string" && v.match(/^(?:https?:\/\/|dns:\/\/\/)?([a-z](?:[a-z0-9-]{0,61}[a-z0-9])?)(?::([0-9]{1,5}))?\/?$/);
    if(!m || m[1]==="localhost" || (m[2] && (!Number(m[2]) || Number(m[2])>65535)))return;
    return m[1];
  }));
  if(labels.size===1)return [...labels][0];
}

async function assignments(root:string,project:string,file:string,keys:Set<string>) {
  const path=resolve(root,file);
  const entries=new Map<string,Assignment>();
  if(await realpath(path).catch(()=>undefined)!==path)return entries;
  const info=await lstat(path).catch(()=>undefined);
  if(!info?.isFile() || info.size>1024*1024)return entries;
  const source=await readFile(path,"utf8");
  let yaml:unknown;
  try {yaml=load(source,{schema:JSON_SCHEMA});} catch {return entries;}
  if(!record(yaml))return entries;
  const env=yaml.envs ?? yaml.env;
  if(!record(env) || (yaml.envs && yaml.env))return entries;
  const lines=source.split(/\r?\n/);
  for(const key of keys){
    if(!Object.hasOwn(env,key))continue;
    const matches=lines.flatMap((line,i)=>line.trimStart().startsWith(key+":")?[i+1]:[]);
    if(matches.length!==1)continue;
    const app=file.match(/^k8s\/([\w.-]+)\/values/)?.[1];
    entries.set(key,{app,site:{file:project+"/"+file,startLine:matches[0]},service:service(env[key])});
  }
  return entries;
}

function addressKey(link:WorkspaceLink) {
  const keys=link.protocol==="grpc" ? link.grpcClients?.flatMap(c=>c.variables) :
    [link.configuration?.variable ?? (link.client.startsWith("env:")?link.client.slice(4):"")];
  const addresses=new Set(keys?.filter(k=>/^[A-Z][A-Z0-9_]*_(?:HOST|URL|ADDRESS|ENDPOINT)$/.test(k) &&
    !/(?:TOKEN|PASSWORD|SECRET|CREDENTIAL|API_KEY)/.test(k)));
  if(addresses.size===1)return [...addresses][0];
}

// Deployment evidence belongs only to the current selection. Never carry
// a previously missing receiver forward when another folder is selected.
export async function explainDeployments(builder:GraphBuilder,check:WorkspaceCheck,ws:WorkspaceSnapshot) {
  const clients=new Map<string,Map<string,WorkspaceLink[]>>();
  for(const link of ws.links) {
    if(!link.review)continue;
    delete link.review.deployment;
    if(link.status!=="unresolved" || !["http","grpc"].includes(link.protocol))continue;
    const key=addressKey(link);
    if(!key)continue;
    const group=clients.get(link.source)??new Map<string,WorkspaceLink[]>();
    const calls=group.get(key)??[];
    calls.push(link);
    group.set(key,calls);
    clients.set(link.source,group);
  }
  if(!clients.size)return;
  const files=new Map<string,string[]>();
  const code=new Set<string>();
  for(const node of builder.nodes.values()){
    if(node.type!=="file" || !node.file)continue;
    const project=String(node.metadata?.projectId);
    const path=node.file.slice(project.length+1);
    if(/\.(?:[cm]?[jt]sx?|go|py|java|kt|rs|cs|rb|php|scala|ex|cpp)$/i.test(path))code.add(project);
    if(!clients.has(project) || !/^(?:\.helm(?:_[\w-]+)?|helm|deploy|k8s(?:\/[\w.-]+)?)\/values(?:-[\w-]+)?\.ya?ml$/.test(path))continue;
    const list=files.get(project)??[];
    list.push(path);
    files.set(project,list);
  }
  for(const project of check.projects){
    const group=clients.get(project.id);
    if(!group)continue;
    const keys=new Set(group.keys());
    const rows=new Map<string,Assignment[]>();
    for(const file of (files.get(project.id)??[]).sort()){
      const entries=await assignments(project.root,project.id,file,keys);
      for(const [key,item] of entries){
        const list=rows.get(key)??[];
        list.push(item);
        rows.set(key,list);
      }
    }
    for(const [variable,all] of rows)for(const link of group.get(variable)??[]){
      const from=link.review!.from;
      const records=all.filter(r=>!r.app || (from.length===1 && from[0]===project.id+"/"+r.app));
      if(!records.length)continue;
      const targets=new Set(records.map(r=>r.service));
      const name=targets.size===1 ? records[0].service : undefined;
      const sites=records.map(r=>r.site);
      const matches=name ? ws.projects.filter(p=>p.available && (p.id===name || p.directory?.split("/").at(-1)===name)) : [];
      const candidate=matches.length===1 ? matches[0] : undefined;
      const state:Hint["state"]=!name || matches.length>1 ? "uncertain" : !candidate ? "outside" :
        link.destination && link.destination!==candidate.id ? "uncertain" :
        !code.has(candidate.id) ? "no_source" :
        link.reason==="missing_handler" && link.destination===candidate.id ? "missing_method" : "candidate";
      // Only project IDs already in the snapshot are displayed. No raw
      // address, host, secret, command, port or other YAML field survives.
      link.review!.deployment={variable,sites,state,project:candidate?.id,commit:candidate?.commit};
      if(state!=="candidate" || !candidate || link.protocol!=="http" || link.destination ||
         link.review?.dynamic || link.reason!=="missing_binding" || link.review?.configured.length)continue;
      const node=builder.nodes.get(candidate.id+"::project:root");
      const collections=node?.metadata?.collections as NonNullable<WorkspaceLink["collection"]>[]|undefined;
      const found=collections?.filter(c=>link.operation==="GET /api/"+c.slug);
      if(found?.length!==1)continue;
      const {route,registration,schema,slug}=found[0];
      const qualify=(s:SourceLocation)=>({...s,file:candidate.id+"/"+s.file});
      link.review!.deployment.collection={slug,route:qualify(route),registration:qualify(registration),schema:qualify(schema)};
    }
  }
}
