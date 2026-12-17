import { explainDeployments } from "./deployment.js";
import {directLocks, type WorkspaceLocks} from "./locks.js";
import { checkoutCommit, verifyMember } from "./revision.js";
import { exclusions } from "../scanner/exclusions.js";
import { createHash } from "node:crypto";
import { ATLAS_VERSION } from "../version.js";
import { realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, relative, resolve } from "node:path";
import { GraphBuilder } from "../core/graph.js";
import type { ArchitectureRisk, GrpcConstant, ScanMetadata, ScanOptions, ScanResult, WorkspaceSnapshot } from "../core/types.js";
import { getViewerFingerprint, hasViewerFiles, writeOutputs } from "../output/writer.js";
import { publish, withWriter } from "../output/publish.js";
import { previousSnapshot, workspaceCache } from "./cache.js";
import { directoryId, type Candidate } from "./discover.js";
import { checkMembers, checkWorkspace, type WorkspaceCheck } from "./check.js";
import { resolveChannels } from "./channels.js";
import { proposeLinks } from "./proposals.js";
import { selectedRules } from "./local-rules.js";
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

export interface SelectionOptions extends Omit<ScanOptions, "projectPath"> {
  directory:string;
  projects:Candidate[];
  discovered:number;
  discovery?:WorkspaceSnapshot["discovery"];
}
type Options=WorkspaceOptions | (SelectionOptions & {selectedRoot?:string});

async function checkSelection(options:Options) {
  if ("workspace" in options) return checkWorkspace(options.workspace,options.ignore);
  const root=resolve(options.directory);
  const rules=await selectedRules(root,options.projects);
  const check=await checkMembers(root,{
    version:1,id:directoryId(basename(root)),environment:rules?.environment ?? "local",
    bindings:rules?.bindings, channels:rules?.channels,
    projects:options.projects.map(({id,path})=>({id,path,grpcDeclarations:rules?.declarations.get(id)})),
  },options.ignore);
  if (rules) check.localRules={bindings:check.bindings.length,channels:check.channels.length,skipped:rules.skipped,ignored:rules.ignored};
  if(check.projects.some((p,i)=>p.root!==resolve(root,options.projects[i].path) ||
    !relative(root,p.root) || relative(root,p.root).startsWith(".."))) {
    throw new Error("A selected directory moved outside the scan root or became a symlink. Repeat atlas scan.");
  }
  // Absolute development links may use the user's original spelling.
  const selected=options.selectedRoot;
  if (selected && selected!==root) {
    if (await realpath(selected)!==root) throw new Error("Workspace changed during the scan. Run atlas scan again.");
    check.projects.forEach((p,i)=>{p.selectedRoot=resolve(selected,options.projects[i].path);});
  }
  return check;
}

function qualifySite(site: unknown, id: string) {
  return site && typeof site === "object" && "file" in site && typeof site.file === "string"
    ? { ...site, file: id + "/" + site.file } : site;
}

function qualifyMetadata(input: Record<string, unknown> | undefined, id: string) {
  if (!input) return {};
  const result = { ...input };
  for (const key of ["evidence", "transportSite", "contractSource", "serviceDeclaration", "methodGap", "methodBinding"]) if (key in result) result[key] = qualifySite(result[key], id);
  if (input.configuration && typeof input.configuration==="object") {
    const config=input.configuration as Record<string,unknown>;
    result.configuration=qualifySite({...config,definition:qualifySite(config.definition,id)},id);
  }
  if(typeof input.transportMethod==="string") result.transportMethod=memberId(id,input.transportMethod);
  for (const key of ["moduleIssues","lifecycle","handlerLifecycle"]) {
    const facts=input[key];
    if (Array.isArray(facts)) result[key]=facts.map(site=>{
      const location=qualifySite(site,id);
      return site?.sourceMethod && typeof site.sourceMethod==="string" ?
        {...location as object,sourceMethod:memberId(id,site.sourceMethod)} : location;
    });
  }
  if (Array.isArray(input.callSites)) result.callSites = input.callSites.map(site => qualifySite(site, id));
  if (typeof input.edgeId === "string") result.edgeId = memberId(id, input.edgeId);
  return result;
}

export async function composeWorkspace(options: Options, scan: (opts: ScanOptions & {grpcConstants?: GrpcConstant[]}) => Promise<ScanResult>, analysisVersion:number): Promise<ScanResult> {
  const started = Date.now();
  // Windows can shorten TEMP to an 8.3 alias and macOS aliases /var.
  // Canonicalize only the selected root. Compare each member to its
  // original relative path so a substituted child symlink is still rejected.
  if ("directory" in options) {
    const selectedRoot=resolve(options.directory);
    options={...options,selectedRoot,directory:await realpath(selectedRoot)};
  }
  const check = await checkSelection(options);
  if (check.status === "invalid" || !check.id || !check.environment) {
    throw new Error("Invalid workspace. " + check.issues.map(i => i.code + " " + i.detail).join(", "));
  }
  const outputPath = "workspace" in options ? workspaceOutput(options.workspace, check.id, options.outputPath)
    : resolve(options.directory,options.outputPath ?? ".atlas");
  for (const project of check.projects) {
    const inside = relative(project.root, outputPath).replaceAll("\\", "/");
    if (!inside || (!inside.startsWith("../") && !inside.startsWith(".atlas/") && inside !== "..")) {
      throw new Error("Workspace output must stay outside member roots or under their .atlas folder.");
    }
  }
  return withWriter(outputPath,()=>compose(options,scan,analysisVersion,check,outputPath,started));
}

async function compose(options:Options,scan:(opts:ScanOptions & {grpcConstants?: GrpcConstant[]})=>Promise<ScanResult>,
    analysisVersion:number,check:WorkspaceCheck,outputPath:string,started:number):Promise<ScanResult> {
  const discoveryRoot="directory" in options ? resolve(options.directory) : undefined;
  const root = "workspace" in options ? dirname(resolve(options.workspace)) : resolve(options.directory);
  const builder = new GraphBuilder();
  const risks: ArchitectureRisk[] = [];
  const stacks = new Map<string, ScanMetadata["detectedStacks"][number]>();
  const checks: (()=>Promise<void>)[] = [];
  const locks:WorkspaceLocks = new Map();
  const workspace: WorkspaceSnapshot = {
    localRules:check.localRules,
    discovery:"directory" in options ? options.discovery : undefined,
    discovered:"discovered" in options ? options.discovered : undefined,
    id: check.id!, environment: check.environment!, revision: "", projects: [], links: [], packages: [],
    issues: check.issues.map(i => i.code + " " + i.detail),
  };
  let filesIgnored = 0, filesScanned = 0, cacheHit = true;
  for (const project of check.projects) {
    const { id, available, version, role, applications } = project;
    const directory="directory" in options ? options.projects.find(p=>p.id===id)?.path : undefined;
    const entry = { id, available, version, role, applications, directory:directory!==id ? directory : undefined };
    if (!available) {
      workspace.projects.push({ ...entry, files: 0, routes: 0 });
      continue;
    }
    const local = (value: string) => memberId(id, value);
    const file = (path: string) => id + "/" + path;
    const cacheId = createHash("sha256").update(project.root).digest("hex").slice(0, 16);
    const memberOutput = resolve(outputPath, "members", id + "-" + cacheId);
    const commit = await checkoutCommit(project.root);
    const result = await scan({ projectPath: project.root, outputPath: memberOutput, discoveryRoot, grpcConstants:project.grpcConstants,
      ignore: options.ignore, incremental: options.incremental, debug: options.debug,
      onProgress: progress => options.onProgress?.({ ...progress, message: "[" + id + "] " + progress.message }) });
    const { metadata, graph } = result;
    filesScanned += metadata.filesScanned;
    filesIgnored += metadata.filesIgnored;
    cacheHit &&= !!metadata.cacheHit;
    checks.push(()=>verifyMember(id,project.root,memberOutput,metadata.inputFingerprint,commit,options.ignore,discoveryRoot,project.grpcConstants));
    workspace.projects.push({ ...entry, commit, revision: metadata.inputFingerprint, files: metadata.filesScanned,
      routes: graph.stats.byNodeType.route ?? 0 });
    for (const stack of metadata.detectedStacks) stacks.set(stack.name, { ...stack, evidence: [] });
    const files=new Set(graph.nodes.flatMap(n=>n.type==="file" && n.file?[n.file]:[]));
    if(files.has("package-lock.json") || files.has("bun.lock")){
      locks.set(id,await directLocks(project.root,files,file=>workspace.issues.push("invalid-lock "+id+"/"+file)));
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
  const providers=new Set([...builder.nodes.values()].flatMap(n=>n.type==="rpc_contract"?[n.metadata?.projectId]:[]));
  const discover=discoveryRoot ? workspace.packages.filter(row=>providers.has(row.provider) &&
    row.packageVersion && row.status!=="conflict" && row.status!=="unknown") : [];
  const schemas=await readClientSchemas(builder,check,excluded,discover);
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
    if (JSON.stringify(await checkSelection(options))!==JSON.stringify(check)) {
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
  workspace.links = resolveLinks(builder, check, locks, workspace.packages, schemas, cache,!!discoveryRoot);
  workspace.links.push(...resolveChannels(builder,check,workspace.issues,cache));
  await explainDeployments(builder,check,workspace);
  if (discoveryRoot && workspace.links.some(l=>l.review)) {
    const proposals=await proposeLinks(builder,check,workspace.links);
    if (proposals.length) workspace.proposals=proposals;
  }
  const graph = builder.toGraph({ name: workspace.id, root, detectedStacks: [...stacks.keys()], createdAt: new Date().toISOString() });
  graph.workspace = workspace;
  Object.assign(metadata,cache.metadata(),{version:graph.version,scanFinishedAt:graph.project.createdAt,durationMs:Date.now()-started});
  await writeOutputs(outputPath, graph, metadata, risks, verify);
  return { graph, metadata, risks, outputPath };
}
