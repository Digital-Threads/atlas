import { lstat,readFile,realpath } from "node:fs/promises";
import { resolve } from "node:path";
import type { GraphBuilder } from "../core/graph.js";
import type { LinkProposal, SourceLocation, WorkspaceLink } from "../core/types.js";
import type { WorkspaceCheck } from "./check.js";

// Compare only static route paths already present in the graph. No environment
// file, CI host, command, query or unrecognized path goes into the report.
async function workflowPaths(project:WorkspaceCheck["projects"][number], files:Set<string>, keys:Set<string>) {
  const found=new Map<string,Map<string,SourceLocation[]>>();
  for (const file of files) {
    const path=resolve(project.root,file);
    if (await realpath(path).catch(()=>undefined)!==path) continue;
    const info=await lstat(path).catch(()=>undefined);
    if (!info?.isFile() || info.size>1024*1024) continue;
    const lines=(await readFile(path,"utf8")).split(/\r?\n/);
    for (const [i,line] of lines.entries()) {
      if (line.trimStart().startsWith("#")) continue;
      // Literal YAML assignments or the replacement arm of a sed expression.
      const direct=line.match(/^\s*(?:-\s+)?([A-Z_][A-Z_0-9]*)\s*[:=]\s*["']?([^"'\s]+)["']?\s*(?:#.*)?$/);
      const replacement=line.match(/^\s*sed\s+[^|]*["']s\|\^([A-Z_][A-Z_0-9]*)(?:[\\]{1,2}s\*)?=\.\*\|\1=([^|]+)\|/);
      const match=direct ?? replacement;
      if (!match || !keys.has(match[1])) continue;
      const url=match[2].match(/^https?:\/\/[a-z0-9.-]+(?::\d+)?(\/[\w-]+(?:\/[\w-]+)*)$/i);
      const paths=found.get(match[1]) ?? new Map<string,SourceLocation[]>();
      const key=url?.[1] ?? "";
      const sites=paths.get(key) ?? [];
      sites.push({file:project.id+"/"+file,startLine:i+1,endLine:i+1});
      paths.set(key,sites);
      found.set(match[1],paths);
    }
  }
  return found;
}

export async function proposeLinks(builder:GraphBuilder,check:WorkspaceCheck,links:WorkspaceLink[]) {
  const groups=new Map<string,WorkspaceLink[]>();
  for (const link of links) {
    if (link.protocol!=="http") continue;
    const key=link.source+"/"+link.client;
    const group=groups.get(key) ?? [];
    group.push(link);
    groups.set(key,group);
  }
  const suggestions:LinkProposal[]=[];
  const members=new Set(check.projects.map(p=>p.id.toLowerCase()));
  const routes=[...builder.nodes.values()].filter(n=>n.type==="route");
  const workflows=new Map<string,Set<string>>();
  const handlers=new Map<string,number>();
  for(const edge of builder.edges.values()) if(edge.type==="handles")handlers.set(edge.from,(handlers.get(edge.from)??0)+1);
  for(const node of builder.nodes.values()) {
    if (node.type!=="workflow" || !node.metadata?.triggers) continue;
    const project=String(node.metadata.projectId);
    const file=node.file?.slice(project.length+1);
    if (!file || !/^(?:\.github\/workflows\/[^/]+|\.gitlab-ci)\.ya?ml$/.test(file)) continue;
    const set=workflows.get(project) ?? new Set<string>();
    set.add(file);
    workflows.set(project,set);
  }
  const paths=new Map<string,Awaited<ReturnType<typeof workflowPaths>>>();
  for (const group of groups.values()) {
    const {source,client,configuration}=group[0];
    if (group.some(l=>l.status!=="unresolved" || !l.review || l.review.configured.length || l.review.operation ||
      l.review.possibleEntries.length || l.destination || !["missing_binding","dynamic_path"].includes(l.reason!))) continue;
    const calls=group.map(l=>l.id);
    const from=group[0].review!.from[0];
    const sameApp=from && group.every(l=>l.review?.from.length===1 && l.review.from[0]===from);
    if (!configuration) {
      const domain=client.toLowerCase();
      if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(domain) ||
        /\.(invalid|example|test|local|localhost|internal|lan|corp|home|svc|cluster|onion)$/.test(domain) ||
        domain.split(".").some(part=>members.has(part)) || members.has(domain) ||
        routes.some(r=>(r.metadata?.hosts as string[] | undefined)?.includes(domain))) continue;
      suggestions.push({kind:"domain",from:sameApp ? from : source+"/*",client,calls});
      continue;
    }
    const variable=configuration.variable ?? (client.startsWith("env:") ? client.slice(4) : undefined);
    if (!variable || !sameApp || !group.some(l=>l.review?.suffix==="") ||
        group.some(l=>l.review?.suffix===undefined || l.configuration?.variable!==configuration.variable)) continue;
    if (!paths.has(source)) {
      const project=check.projects.find(p=>p.id===source)!;
      const keys=new Set(links.filter(l=>l.source===source && l.configuration).map(l=>l.configuration!.variable ?? l.client.slice(4)));
      paths.set(source,await workflowPaths(project,workflows.get(source)??new Set(),keys));
    }
    const values=paths.get(source)?.get(variable);
    if (!values || values.size!==1) continue;
    const [basePath,sites]=[...values][0];
    if (!basePath) continue;
    const matches=routes.filter(r=>r.metadata?.path===basePath &&
      group.some(l=>l.review?.suffix==="" && l.operation.split(" ")[0]===r.metadata?.httpMethod));
    if (matches.length!==1) continue;
    const route=matches[0];
    const meta=route.metadata!;
    const scope=meta.app as {bindingName?:string;localName?:string;prefixUnknown?:boolean};
    const app=scope?.bindingName ?? scope?.localName;
    const target=check.projects.find(p=>p.id===meta.projectId);
    if (!target || target.id===source || !app || !target.applications.includes(app) || scope.prefixUnknown ||
      meta.unknownConstraint || (meta.versions as unknown[])?.length || (meta.hosts as unknown[])?.length ||
      handlers.get(route.id)!==1) continue;
    suggestions.push({kind:"route",from,client,calls,variable,sites,basePath,entry:route.id,target:target.id+"/"+app});
  }
  return suggestions.sort((a,b)=>a.kind===b.kind ? (a.from+a.client).localeCompare(b.from+b.client) : a.kind==="route" ? -1:1);
}
