import type { Excluded } from "../scanner/exclusions.js";
import { installedPackage } from "./installed.js";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Project, type SourceFile } from "ts-morph";
import { contractOperation } from "../adapters/nest-operations.js";
import type { GraphBuilder } from "../core/graph.js";
import type { WorkspaceSnapshot } from "../core/types.js";
import type { WorkspaceCheck } from "./check.js";

export type WorkspaceLocks = Map<string, Record<string, { version?: string }>>;
interface Reference { package: string; path: string[]; prefix: string; base: string }

export async function linkPackages(builder: GraphBuilder, check: WorkspaceCheck, locks: WorkspaceLocks, snapshot: WorkspaceSnapshot, excluded: Excluded) {
  const nodes = [...builder.nodes.values()];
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
      const lock = locks.get(consumer)?.["node_modules/" + pkg.name]?.version;
      const installed = lock && /^[\w.+-]+$/.test(lock) ? lock : undefined;
      const version = member.version;
      const pinned = /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(requested) ? requested : undefined;
      const local = await installedPackage(check.projects.find(p=>p.id===consumer)!.root,pkg.name,excluded);
      const compared = local?.version ?? installed ?? pinned;
      const conflict = new Set([pinned,installed,local?.version].filter(Boolean)).size>1;
      const status = conflict ? "conflict" : !compared || candidates.length !== 1 ? "unknown" : compared === version ? "match" : "mismatch";
      const row: WorkspaceSnapshot["packages"][number] = { consumer, provider, name: pkg.name,
        requested: /^[\w.~*^+-]+$/.test(requested) ? requested : "unknown",
        version, installed, packageVersion:local?.version, status, candidates: 0, resolved: 0 };
      snapshot.packages.push(row);
      const operations=refs.filter(n => n.metadata?.projectId === consumer);
      const actual=operations.length && local ? await readContracts(provider,member.root,local.main,builder,local.read) : undefined;
      if (actual) row.fingerprint=actual.fingerprint;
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
        for (const [key, edge] of builder.edges) {
          if (edge.from !== node.id && edge.to !== node.id) continue;
          builder.edges.delete(key);
          builder.addEdge({ ...edge, id: undefined, from: edge.from === node.id ? id : edge.from, to: edge.to === node.id ? id : edge.to });
        }
        builder.nodes.delete(node.id);
        if (!useLocal) builder.addEdge({ from: id, type: "references", to: provider + "::file:" + operation.source.file, source: "config" });
        row.resolved++;
      }
    }
  }
  for (const p of snapshot.projects) p.routes = [...builder.nodes.values()].filter(n => n.type === "route" && n.metadata?.projectId === p.id).length;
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
