import type { ClientUnit } from "../core/client.js";
import type { Excluded } from "../scanner/exclusions.js";
import { installedPackage, pointsToMember } from "./installed.js";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Project, type SourceFile } from "ts-morph";
import { contractOperation } from "../adapters/nest-operations.js";
import type { GraphBuilder } from "../core/graph.js";
import type { WorkspaceSnapshot } from "../core/types.js";
import type { WorkspaceCheck } from "./check.js";
import type { WorkspaceLocks } from "./locks.js";

interface Reference { package: string; path: string[]; prefix: string; base: string }

export async function linkPackages(builder: GraphBuilder, check: WorkspaceCheck, locks: WorkspaceLocks, snapshot: WorkspaceSnapshot, excluded: Excluded) {
  const nodes = [...builder.nodes.values()];
  const replacements=new Map<string,string>();
  const packages = new Map<string, { name: string; main?: string; dependencies?: Record<string,string> }>();
  for (const p of check.projects) {
    if (!builder.hasNode(p.id + "::file:package.json")) continue;
    try {
      const pkg = JSON.parse(await readFile(resolve(p.root, "package.json"), "utf8"));
      if (typeof pkg.name === "string") packages.set(p.id, pkg);
    } catch { snapshot.issues.push("invalid-package " + p.id); }
  }
  for (const [provider, pkg] of packages) {
    const member = check.projects.find(p => p.id === provider)!;
    if (!member.version) continue;
    const candidates = [...packages.values()].filter(item => item.name === pkg.name);
    const refs = nodes.filter(n => n.type === "unresolved_operation" && (n.metadata?.contractRef as Reference)?.package === pkg.name);
    let loaded: Awaited<ReturnType<typeof readContracts>> | undefined;
    for (const [consumer, project] of packages) {
      const requested = project.dependencies?.[pkg.name];
      if (typeof requested !== "string" || consumer === provider) continue;
      const resolution = locks.get(consumer)?.["node_modules/" + pkg.name];
      const lock = resolution?.version;
      const installed = lock && /^[\w.+-]+$/.test(lock) ? lock : undefined;
      const version = member.version;
      const pinned = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(requested) ? requested : undefined;
      const local = await installedPackage(check.projects.find(p=>p.id===consumer)!.root,pkg.name,excluded);
      const compared = local?.version ?? installed ?? pinned;
      const conflict = resolution?.conflict || !!(resolution?.staleNpm && local?.version!==installed) ||
        new Set([pinned,installed,local?.version].filter(Boolean)).size>1;
      const status = conflict ? "conflict" : !compared || candidates.length !== 1 ? "unknown" : compared === version ? "match" : "mismatch";
      const row: WorkspaceSnapshot["packages"][number] = { consumer, provider, name: pkg.name,
        requested: /^[\w.~*^+-]+$/.test(requested) ? requested : "unknown",
        version, installed, lockfile:resolution?.bun?"bun.lock":undefined, staleNpm:resolution?.staleNpm, packageVersion:local?.version, status, candidates: 0, resolved: 0 };
      snapshot.packages.push(row);
      const operations=refs.filter(n => n.metadata?.projectId === consumer);
      const clients=builder.nodes.get(consumer+"::project:root")?.metadata?.clientUnits as ClientUnit[]|undefined;
      const calls=clients?.flatMap(unit=>unit.contractCalls?.filter(c=>c.package===pkg.name).map(site=>({site,unit}))??[])??[];
      const actual=(operations.length || calls.length) && local ? await readContracts(provider,member.root,local.main,builder,local.read) : undefined;
      if (actual) row.fingerprint=actual.fingerprint;
      if(calls.length && candidates.length===1 && !conflict){
        const linked=!local && await pointsToMember(check.projects.find(p=>p.id===consumer)!.root,pkg.name,member.root,excluded,member.selectedRoot);
        if(linked)row.fingerprint="member:"+member.id;
        const source=actual?.entry ? actual : linked || status==="match" ? loaded ??= await readContracts(provider,member.root,pkg.main,builder) : undefined;
        if(source?.entry)for(const {unit,site} of calls){
          const op=contractOperation(source.entry,source.files,site.path);
          if(!op || !op.path.startsWith("/"))continue;
          unit.requests.push({source:"http",via:site.via,label:op.method+" "+op.path,line:site.line,
            contract:{package:pkg.name,version:actual?.entry?local?.version:version,path:site.path,
              linked:linked||undefined,requested:linked?row.requested:undefined,wrapped:site.wrapped||undefined,
              file:(actual?.entry?consumer+"/node_modules/"+pkg.name:provider)+"/"+op.source.file,line:op.source.startLine}});
        }
      }
      for (const node of operations) {
        const meta = node.metadata!;
        const ref = meta.contractRef as Reference;
        const useLocal=!!actual?.entry && !conflict;
        const source=useLocal ? actual : loaded ??= await readContracts(provider, member.root, pkg.main, builder);
        const operation = source.entry && contractOperation(source.entry, source.files, ref.path);
        if (!operation) continue;
        const address = ("/" + [ref.prefix, ref.base, operation.path].join("/")).replace(/\/+/g, "/").replace(/\/$/, "") || "/";
        const label = operation.method + " " + address;
        const origin=useLocal ? consumer+"/node_modules/"+pkg.name : provider;
        const contractSource = { ...operation.source, file: origin + "/" + operation.source.file };
        row.candidates++;
        if (candidates.length !== 1) continue;
        if (!useLocal && status !== "match") {
          meta.contractCandidate = { label, status, version, provider, source: contractSource };
          continue;
        }
        const app = meta.app as { id: string };
        const localId = "route:" + operation.method + ":" + address + "@" + encodeURIComponent(app.id) +
          "?" + encodeURIComponent(JSON.stringify([meta.versions, meta.hosts]));
        const id = consumer + "::" + localId;
        if (builder.hasNode(id)) {
          snapshot.issues.push("duplicate-operation " + consumer + " " + label);
          continue;
        }
        builder.addNode({ ...node, id, name: label, label, type: "route", metadata: { ...meta, localId,
          addressUnknown: false, path: address, method: operation.method, httpMethod: operation.method, contractSource } });
        replacements.set(node.id,id);
        builder.nodes.delete(node.id);
        if (!useLocal) builder.addEdge({ from: id, type: "references", to: provider + "::file:" + operation.source.file, source: "config" });
        row.resolved++;
      }
    }
  }
  // Rewrite an edge once even when both endpoints have new identities.
  if(replacements.size)for(const [key,edge] of builder.edges){
    const from=replacements.get(edge.from),to=replacements.get(edge.to);
    if(!from && !to)continue;
    builder.edges.delete(key);
    builder.addEdge({...edge,id:undefined,from:from??edge.from,to:to??edge.to});
  }
  const counts=new Map<string,number>();
  for(const node of builder.nodes.values())if(node.type==="route"){
    const id=String(node.metadata?.projectId);
    counts.set(id,(counts.get(id)??0)+1);
  }
  for(const p of snapshot.projects)p.routes=counts.get(p.id)??0;
}

async function readContracts(provider: string, root: string, main: string | undefined, builder: GraphBuilder,
  local?:(path:string)=>Promise<string|undefined>) {
  const hash=createHash("sha256").update(main ?? "");
  const project = new Project({ useInMemoryFileSystem: true, skipLoadingLibFiles: true, skipFileDependencyResolution: true });
  const files = new Map<SourceFile, string>();
  for (const node of builder.nodes.values()) {
    if (node.type !== "file" || node.metadata?.projectId !== provider || !node.file?.endsWith(".ts")) continue;
    const path = node.file.slice(provider.length + 1);
    const content = local ? await local(path) : await readFile(resolve(root, path), "utf8");
    if (content===undefined) continue;
    hash.update(JSON.stringify([path,content]));
    files.set(project.createSourceFile("/" + path, content), path);
  }
  const entry = typeof main === "string" ? project.getSourceFile("/" + main.replace(/^\.\//,"")) :
    project.getSourceFile("/src/index.ts") ?? project.getSourceFile("/index.ts");
  return { files, entry, fingerprint:hash.digest("hex") };
}
