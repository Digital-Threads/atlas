import { checkoutCommit, verifyMember } from "./revision.js";
import { exclusions } from "../scanner/exclusions.js";
import { createHash } from "node:crypto";
import { ATLAS_VERSION } from "../version.js";
import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { GraphBuilder } from "../core/graph.js";
import type { ArchitectureRisk, ScanMetadata, ScanOptions, ScanResult, WorkspaceSnapshot } from "../core/types.js";
import { getViewerFingerprint, hasViewerFiles, writeOutputs } from "../output/writer.js";
import { publish, withWriter } from "../output/publish.js";
import { previousSnapshot, workspaceCache } from "./cache.js";
import { checkWorkspace, type WorkspaceCheck } from "./check.js";
import { resolveChannels } from "./channels.js";
import { resolveLinks } from "./links.js";
import { readClientSchemas } from "./installed.js";
import { linkPackages } from "./contracts.js";

export function workspaceOutput(filename: string, id: string, path?: string) {
  return resolve(dirname(filename), path ?? ".atlas/workspaces/" + id);
}

export function memberId(project: string, local: string) {
  return project + "::" + local;
}

export interface WorkspaceOptions extends Omit<ScanOptions, "projectPath"> {
  workspace: string;
}

function qualifySite(site: unknown, id: string) {
  return site && typeof site === "object" && "file" in site && typeof site.file === "string"
    ? { ...site, file: id + "/" + site.file } : site;
}

function qualifyMetadata(input: Record<string, unknown> | undefined, id: string) {
  if (!input) return {};
  const result = { ...input };
  for (const key of ["evidence", "contractSource"]) if (key in result) result[key] = qualifySite(result[key], id);
  if (Array.isArray(input.callSites)) result.callSites = input.callSites.map(site => qualifySite(site, id));
  if (typeof input.edgeId === "string") result.edgeId = memberId(id, input.edgeId);
  return result;
}

export async function composeWorkspace(options: WorkspaceOptions, scan: (opts: ScanOptions) => Promise<ScanResult>, analysisVersion:number): Promise<ScanResult> {
  const started = Date.now();
  const check = await checkWorkspace(options.workspace, options.ignore);
  if (check.status === "invalid" || !check.id || !check.environment) {
    throw new Error("Invalid workspace. " + check.issues.map(i => i.code + " " + i.detail).join(", "));
  }
  const outputPath = workspaceOutput(options.workspace, check.id, options.outputPath);
  for (const project of check.projects) {
    const inside = relative(project.root, outputPath).replaceAll("\\", "/");
    if (!inside || (!inside.startsWith("../") && !inside.startsWith(".atlas/") && inside !== "..")) {
      throw new Error("Workspace output must stay outside member roots or under their .atlas folder.");
    }
  }
  return withWriter(outputPath,()=>compose(options,scan,analysisVersion,check,outputPath,started));
}

async function compose(options:WorkspaceOptions,scan:(opts:ScanOptions)=>Promise<ScanResult>,
    analysisVersion:number,check:WorkspaceCheck,outputPath:string,started:number):Promise<ScanResult> {
  const root = dirname(resolve(options.workspace));
  const builder = new GraphBuilder();
  const risks: ArchitectureRisk[] = [];
  const stacks = new Map<string, ScanMetadata["detectedStacks"][number]>();
  const checks: (()=>Promise<void>)[] = [];
  const locks = new Map<string, Record<string, { version?: string }>>();
  const workspace: WorkspaceSnapshot = {
    id: check.id!, environment: check.environment!, revision: "", projects: [], links: [], packages: [],
    issues: check.issues.map(i => i.code + " " + i.detail),
  };
  let filesIgnored = 0, filesScanned = 0, cacheHit = true;
  for (const project of check.projects) {
    const { id, available, version, role, applications } = project;
    const entry = { id, available, version, role, applications };
    if (!available) {
      workspace.projects.push({ ...entry, files: 0, routes: 0 });
      continue;
    }
    const local = (value: string) => memberId(id, value);
    const file = (path: string) => id + "/" + path;
    const cacheId = createHash("sha256").update(project.root).digest("hex").slice(0, 16);
    const memberOutput = resolve(outputPath, "members", id + "-" + cacheId);
    const commit = await checkoutCommit(project.root);
    const result = await scan({ projectPath: project.root, outputPath: memberOutput,
      ignore: options.ignore, incremental: options.incremental, debug: options.debug,
      onProgress: progress => options.onProgress?.({ ...progress, message: "[" + id + "] " + progress.message }) });
    const { metadata, graph } = result;
    filesScanned += metadata.filesScanned;
    filesIgnored += metadata.filesIgnored;
    cacheHit &&= !!metadata.cacheHit;
    checks.push(()=>verifyMember(project.root,memberOutput,metadata.inputFingerprint,commit,options.ignore));
    workspace.projects.push({ ...entry, commit, revision: metadata.inputFingerprint, files: metadata.filesScanned,
      routes: graph.stats.byNodeType.route ?? 0 });
    for (const stack of metadata.detectedStacks) stacks.set(stack.name, { ...stack, evidence: [] });
    if (graph.nodes.some(n => n.id === "file:package-lock.json")) {
      try {
        const pkg = JSON.parse(await readFile(resolve(project.root, "package-lock.json"), "utf8"));
        if (pkg.packages) locks.set(id, pkg.packages);
      } catch { workspace.issues.push("invalid-lock " + id); }
    }
    for (const n of graph.nodes) {
      const meta = qualifyMetadata(n.metadata, id);
      delete meta.root;
      if (n.type === "rpc_contract") meta.packageName = graph.project.name;
      if (["route", "graphql_operation", "unresolved_operation"].includes(n.type)) {
        const app = meta.app as { id: string; name: string; file: string; line: number } | undefined;
        const folder = n.file?.match(/^(?:apps|services)\/([^/]+)\//)?.[1];
        const localName = app?.name ?? folder ?? (applications.length === 1 ? applications[0] : undefined);
        meta.app = { ...app, id: local(app?.id ?? "app:" + (localName ?? "?")),
          name: id + (localName === "main" ? "" : " / " + (localName ?? "?")), localName,
          file: file(app?.file ?? n.file ?? ""), line: app?.line ?? n.sourceLocation?.startLine ?? 1 };
      }
      builder.addNode({ ...n, id: local(n.id), file: n.file && file(n.file),
        sourceLocation: n.sourceLocation && { ...n.sourceLocation, file: file(n.sourceLocation.file) },
        metadata: { ...meta, projectId: id, localId: n.id } });
    }
    for (const e of graph.edges) {
      builder.addEdge({ ...e, id: local(e.id), from: local(e.from), to: local(e.to), metadata: qualifyMetadata(e.metadata, id) });
    }
    for (const pending of graph.unresolvedEdges ?? []) {
      builder.addEdge({ from: local(pending.from), to: local(pending.to), type: pending.type, label: pending.label });
    }
    for (const risk of result.risks) risks.push({ ...risk, id: local(risk.id), nodeId: risk.nodeId && local(risk.nodeId),
      file: risk.file && file(risk.file), metadata: qualifyMetadata(risk.metadata, id) });
  }
  const excluded = exclusions(options.ignore);
  await linkPackages(builder, check, locks, workspace, excluded);
  const schemas=await readClientSchemas(builder,check,excluded);
  const previous=options.incremental===false ? undefined : await previousSnapshot(outputPath,root,workspace.id);
  const cache=workspaceCache(workspace,check,schemas,analysisVersion,previous);
  workspace.revision=cache.revision;
  const viewerFingerprint=await getViewerFingerprint();
  const metadata: ScanMetadata = {
    version: ATLAS_VERSION, projectName: workspace.id, projectRoot: root, scanStartedAt: new Date(started).toISOString(),
    workspaceEnvironment:workspace.environment,
    scanFinishedAt: new Date().toISOString(), durationMs: Date.now() - started, filesScanned, filesIgnored, cacheHit:false,
    detectedStacks: [...stacks.values()], inputFingerprint: workspace.revision, viewerFingerprint,
  };
  const verify = async () => {
    if (JSON.stringify(await checkWorkspace(options.workspace, options.ignore))!==JSON.stringify(check)) {
      throw new Error("Workspace changed during the scan. Run atlas scan again.");
    }
    for (const current of checks) await current();
  };
  if (cacheHit && previous && previous.metadata.inputFingerprint===cache.revision) {
    const {graph}=previous;
    const reused={...previous.metadata,...metadata,cacheHit:true,reusedLinks:graph.workspace!.links.length};
    options.onProgress?.({stage:"write_outputs",message:"Reusing the workspace graph and service links."});
    const riskFile=await stat(resolve(outputPath,"risks.json")).catch(()=>undefined);
    if (previous.metadata.viewerFingerprint!==viewerFingerprint || !riskFile?.size || !await hasViewerFiles(outputPath,graph.workspace)) {
      await writeOutputs(outputPath,graph,reused,risks,verify);
    } else {
      await verify();
      await publish(outputPath,stage=>writeFile(resolve(stage,"metadata.json"),JSON.stringify(reused,null,2)+"\n"));
    }
    return {graph,metadata:reused,risks,outputPath};
  }
  workspace.links = resolveLinks(builder, check, locks, workspace.packages, schemas, cache);
  workspace.links.push(...resolveChannels(builder,check,workspace.issues,cache));
  const graph = builder.toGraph({ name: workspace.id, root, detectedStacks: [...stacks.keys()], createdAt: new Date().toISOString() });
  graph.workspace = workspace;
  Object.assign(metadata,cache.metadata(),{version:graph.version,scanFinishedAt:graph.project.createdAt,durationMs:Date.now()-started});
  await writeOutputs(outputPath, graph, metadata, risks, verify);
  return { graph, metadata, risks, outputPath };
}
