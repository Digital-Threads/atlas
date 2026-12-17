import { grpcJsHandlers } from "./adapters/grpc-js.js";
import { goRoutes } from "./adapters/go.js";
import { createHash } from "node:crypto";
import { composeWorkspace, type WorkspaceOptions, type SelectionOptions } from "./workspace/scan.js";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, relative, resolve } from "node:path";
import { scanApiDeclarations } from "./adapters/api-declarations.js";
import { scanClient } from "./adapters/client.js";
import { NestAdapter } from "./adapters/nest-adapter.js";
import { payloadCollections } from "./adapters/payload.js";
import { parseProto } from "./adapters/proto.js";
import { ProjectAdapter } from "./adapters/project-adapter.js";
import { enrichGraphDescriptions } from "./core/descriptions.js";
import { GraphBuilder } from "./core/graph.js";
import type { ArchitectureGraph, ArchitectureRisk, GrpcConstant, ScanMetadata, ScanOptions, ScanResult, ScannedFile } from "./core/types.js";
import { detectStacks, NEST_CONFIDENCE_THRESHOLD } from "./detector/stack-detector.js";
import { generateReport } from "./output/report.js";
import { getViewerFingerprint, hasViewerFiles, writeMemberCache, writeOutputs } from "./output/writer.js";
import { publish, withWriter } from "./output/publish.js";
import { detectRisks } from "./risks/risk-detector.js";
import { fingerprintFiles, scanFiles } from "./scanner/file-scanner.js";
import { mergeRuntimeEvidence, readRuntimeEvents } from "./runtime/merge.js";

export * from "./core/types.js";
export * from "./core/client.js";
export { querySearch } from "./core/search.js";
export { queryInventory, type InventoryOptions } from "./core/inventory.js";
export * from "./core/request-flow.js";
export * from "./core/transactions.js";
export * from "./core/compare-links.js";
export * from "./core/request-effects.js";
export * from "./core/table-requests.js";
export * from "./core/impact.js";
export * from "./core/quality.js";
export * from "./core/file-context.js";
export * from "./core/delivery.js";
export * from "./core/infrastructure.js";
export * from "./core/data-history.js";
export * from "./core/navigation.js";
export {indexDatabase, tableAccess, type TableInfo, type TableLink, type TableAccess} from "./core/database.js";
export { checkWorkspace, type WorkspaceCheck } from "./workspace/check.js";
export { memberId, workspaceOutput, type WorkspaceOptions } from "./workspace/scan.js";
export { discoverProjects } from "./workspace/discover.js";
export function scanWorkspace(options: WorkspaceOptions | SelectionOptions) {
  return composeWorkspace(options, member => scanToDisk(member, "member"), ANALYSIS_CACHE_VERSION);
}
export { enrichGraphDescriptions } from "./core/descriptions.js";
export { GraphBuilder, GraphQuery } from "./core/graph.js";
export { detectRisks } from "./risks/risk-detector.js";
export { generateReport } from "./output/report.js";
export { getBrowserLaunch, openBrowser } from "./server/open-browser.js";
export { serveViewer } from "./server/viewer-server.js";
export { scanFiles } from "./scanner/file-scanner.js";
export { mergeRuntimeEvidence, readRuntimeEvents } from "./runtime/merge.js";
export { attachNestRuntime, type NestTraceOptions } from "./runtime/nest.js";
export { createNestRuntimeInterceptor, RuntimeTracer } from "./runtime/tracer.js";
export type { RuntimeTracerOptions, RuntimeSpan } from "./runtime/tracer.js";
export type { FileScanOptions, FileScanResult } from "./scanner/file-scanner.js";

const ANALYSIS_CACHE_VERSION = 84;

export async function scanProject(options: ScanOptions): Promise<ScanResult> {
  return scanToDisk(options, "project");
}

type ProjectInput = ScanOptions & {grpcConstants?: GrpcConstant[]};

async function scanToDisk(options: ProjectInput, target: "project" | "member"): Promise<ScanResult> {
  if (!(await stat(options.projectPath)).isDirectory()) throw new Error("Expected a project directory");
  const output = resolve(options.projectPath,options.outputPath ?? ".atlas");
  return withWriter(output,()=>scanMember(options, target));
}

async function scanMember(options: ProjectInput, target: "project" | "member"): Promise<ScanResult> {
  const started = Date.now();
  const scanStartedAt = new Date(started).toISOString();
  const projectRoot = resolve(options.projectPath);
  const outputPath = resolve(projectRoot, options.outputPath ?? ".atlas");
  const relativeOutput = relative(projectRoot, outputPath).replaceAll("\\", "/");
  const ignoredPaths = relativeOutput && relativeOutput !== "." && !relativeOutput.startsWith("../") ? [relativeOutput] : [];
  options.onProgress?.({ stage: "scan_files", message: "Scanning files..." });
  const fileScan = await scanFiles(projectRoot, {
    ignoredPaths, ignore: options.ignore, discoveryRoot:options.discoveryRoot,
    cachePath: resolve(outputPath, "cache", "files.json"),
    useCache: options.incremental !== false,
  });
  const packageFile = fileScan.files.find(f => f.path === "package.json");
  const packageJson = packageFile && await readJson(packageFile.absolutePath);
  const projectName = String(packageJson?.name ?? basename(projectRoot));
  function describeStack(stacks: ScanMetadata["detectedStacks"], cached = false) {
    const nest = stacks.find(stack => stack.name === "nestjs");
    const skipped = nest && nest.confidence < NEST_CONFIDENCE_THRESHOLD;
    const nested = !packageFile && !nest && fileScan.files.some(file => /^[^/]+\/(package|nest-cli)\.json$/.test(file.path));
    if (skipped || nested) {
      const reason = nest ? `confidence ${nest.confidence} below ${NEST_CONFIDENCE_THRESHOLD}` : "nested projects found";
      options.onProgress?.({
        stage: "detect_stack",
        message: `Warning: NestJS analysis skipped (${reason}). This graph omits NestJS request paths. ` +
          "Run atlas scan --path <service-root> or atlas scan --workspace atlas.workspace.yaml for multiple services.",
      });
    } else if (!cached) {
      options.onProgress?.({
        stage: "detect_stack",
        message: nest
          ? `NestJS detected with confidence ${nest.confidence}`
          : stacks.some(stack=>stack.name==="go") ? "Checking HTTP route registrations in Go..."
          : stacks.some(stack=>stack.name==="grpc-js") ? "Checking gRPC handler factories..."
          : fileScan.files.some(f=>/^\.[jt]sx$/.test(f.extension)) ? "Checking client components and requests..."
          : "No supported framework detected. Generating a basic project graph.",
      });
    }
  }
  const inputFingerprint = fingerprintFiles(fileScan.files, options.ignore, options.grpcConstants);
  const viewerFingerprint = target === "project" ? await getViewerFingerprint() : undefined;
  options.onProgress?.({
    stage: "scan_files",
    message: `${fileScan.files.length} files found (${fileScan.hashed} hashed, ${fileScan.reused} unchanged)`,
  });
  if (options.incremental !== false) {
    const cached = await loadCachedAnalysis(outputPath, inputFingerprint);
    if (cached && cached.metadata.projectRoot === projectRoot && cached.graph.project.root === projectRoot) {
      describeStack(cached.metadata.detectedStacks, true);
      const finished = Date.now();
      const metadata: ScanMetadata = {
        ...cached.metadata,
        scanStartedAt,
        scanFinishedAt: new Date(finished).toISOString(),
        durationMs: finished - started,
        filesScanned: fileScan.files.length,
        filesIgnored: fileScan.ignored,
        filesHashed: fileScan.hashed,
        filesReused: fileScan.reused,
        cacheHit: true,
        inputFingerprint,
        analysisCacheVersion: ANALYSIS_CACHE_VERSION,
        viewerFingerprint,
      };
      options.onProgress?.({ stage: "parse_architecture", message: "No source changes. Reusing the cached architecture graph." });
      if (target === "project" && (cached.metadata.viewerFingerprint !== viewerFingerprint || !await hasViewerFiles(outputPath))) {
        options.onProgress?.({ stage: "write_outputs", message: "Refreshing viewer assets..." });
        await writeOutputs(outputPath, cached.graph, metadata, cached.risks);
      } else {
        await publish(outputPath,stage => writeFile(resolve(stage, "metadata.json"), JSON.stringify(metadata, null, 2) + "\n"));
      }
      return { graph: cached.graph, metadata, risks: cached.risks, outputPath };
    }
  }
  options.onProgress?.({ stage: "detect_stack", message: "Detecting project stack..." });
  const detectedStacks = await detectStacks(projectRoot, fileScan.files);
  describeStack(detectedStacks);
  const builder = new GraphBuilder();

  builder.addNode({ id: "project:root", type: "project", label: projectName, name: projectName, file: ".", source: "config", confidence: 1, metadata: { root: projectRoot } });
  for (const file of fileScan.files) {
    const metadata = file.extension === ".env"
      ? { extension: file.extension, lastModified: file.lastModified, sensitive: true, valuesStored: false }
      : { extension: file.extension, size: file.size, hash: file.hash, lastModified: file.lastModified };
    builder.addNode({ id: `file:${file.path}`, type: "file", label: file.path, name: basename(file.path), file: file.path, language: languageFor(file.extension), source: "static_analysis", confidence: 1, metadata });
    if ([".json", ".yml", ".yaml"].includes(file.extension) && file.path !== "package.json") {
      builder.addNode({ id: `config:${file.path}`, type: "config", label: file.path, name: basename(file.path), file: file.path, language: languageFor(file.extension), source: "config", confidence: 1 });
      builder.addEdge({ from: `file:${file.path}`, to: `config:${file.path}`, type: "declares", source: "config", confidence: 1 });
    }
  }
  addFileHierarchy(builder, projectRoot, fileScan.files.map((file) => file.path));
  for (const file of fileScan.files) {
    if (file.extension === ".proto") parseProto(builder, file.path, await readFile(file.absolutePath, "utf8"));
  }

  const contentReads = new Map<string, Promise<string>>();
  const readScannedFile = (file: ScannedFile) => {
    let pending = contentReads.get(file.path);
    if (!pending) {
      pending = readFile(file.absolutePath, "utf8").catch(() => "");
      contentReads.set(file.path, pending);
      void pending.then(() => {
        if (contentReads.get(file.path) === pending) contentReads.delete(file.path);
      });
    }
    return pending;
  };
  const packages=new Set(["dependencies","devDependencies","peerDependencies","optionalDependencies"].flatMap(field=>
    Object.keys(packageJson?.[field] ?? {})));
  const adapterContext = { projectRoot, packages, grpcConstants:options.grpcConstants, files: fileScan.files, detectedStacks, readFile: readScannedFile, debug: options.debug };
  await grpcJsHandlers(adapterContext,builder);
  await goRoutes(adapterContext,builder);
  const clientUnits=await scanClient(adapterContext);
  const apiDeclarations=await scanApiDeclarations(adapterContext);
  if(clientUnits.length || apiDeclarations.length) {
    const root=builder.nodes.get("project:root")!;
    builder.addNode({...root,metadata:{...root.metadata,
      ...(clientUnits.length?{clientUnits}:{}),...(apiDeclarations.length?{apiDeclarations}:{})}});
  }
  const collections=await payloadCollections(adapterContext);
  if(collections.length) {
    const root=builder.nodes.get("project:root")!;
    builder.addNode({...root,metadata:{...root.metadata,collections}});
  }
  const adapters = [new NestAdapter(), new ProjectAdapter()];
  const detections = await Promise.all(adapters.map((adapter) => adapter.detect(adapterContext)));
  const activeAdapters = adapters.filter((_, index) => detections[index].detected);
  if (activeAdapters.length) {
    options.onProgress?.({
      stage: "parse_architecture",
      message: `Parsing architecture with ${activeAdapters.map((adapter) => adapter.name).join(" and ")}...`,
    });
    const adapterResults = await Promise.all(activeAdapters.map(async (adapter) => ({
      adapter,
      result: await adapter.scan(adapterContext),
    })));
    for (const { adapter, result } of adapterResults) {
      for (const node of await adapter.buildNodes(result)) builder.addNode(node);
      for (const edge of await adapter.buildEdges(result)) builder.addEdge(edge);
      if (options.debug) for (const warning of result.warnings) console.error(`[debug] ${warning}`);
    }
  }

  options.onProgress?.({ stage: "build_graph", message: "Building architecture graph..." });
  const integrityErrors = builder.validate();
  if (integrityErrors.length) throw new Error(`Graph integrity check failed: ${integrityErrors[0]}`);
  const project = { name: projectName, root: projectRoot, detectedStacks: detectedStacks.map((stack) => stack.name), createdAt: new Date().toISOString() };
  let graph = builder.toGraph(project);
  options.onProgress?.({ stage: "detect_risks", message: "Detecting architecture risks..." });
  const risks = detectRisks(graph);
  for (const item of risks) {
    builder.addNode({ id: item.id, type: "risk", label: item.title, name: item.title, file: item.file, source: "static_analysis", confidence: 1, metadata: { ...item.metadata, severity: item.severity, riskType: item.type, description: item.description, recommendation: item.recommendation } });
  }
  for (const item of risks) if (item.nodeId && builder.hasNode(item.nodeId)) builder.addEdge({ from: item.id, to: item.nodeId, type: "references", source: "static_analysis", confidence: 1 });
  graph = enrichGraphDescriptions(builder.toGraph(project));
  if (options.debug) {
    for (const edge of graph.unresolvedEdges ?? []) {
      console.error("[debug] Unresolved edge", edge.from, edge.type, edge.to, "missing", edge.missing.join(", "));
    }
  }

  const finished = Date.now();
  const metadata: ScanMetadata = {
    version: graph.version,
    projectName,
    projectRoot,
    scanStartedAt,
    scanFinishedAt: new Date(finished).toISOString(),
    durationMs: finished - started,
    filesScanned: fileScan.files.length,
    filesIgnored: fileScan.ignored,
    filesHashed: fileScan.hashed,
    filesReused: fileScan.reused,
    cacheHit: false,
    inputFingerprint,
    analysisCacheVersion: ANALYSIS_CACHE_VERSION,
    viewerFingerprint,
    detectedStacks,
  };
  if (target === "member") {
    options.onProgress?.({ stage: "write_outputs", message: "Saving project analysis for the workspace..." });
    await writeMemberCache(outputPath, graph, metadata, risks);
  } else {
    options.onProgress?.({ stage: "write_outputs", message: "Writing graph, report, and viewer..." });
    await writeOutputs(outputPath, graph, metadata, risks);
  }
  return { graph, metadata, risks, outputPath };
}

export async function loadGraph(projectPath: string, outputPath = ".atlas"): Promise<ArchitectureGraph> {
  return JSON.parse(await readFile(resolve(projectPath, outputPath, "graph.json"), "utf8"));
}

export async function regenerateReport(projectPath: string, outputPath = ".atlas"): Promise<string> {
  const output = resolve(projectPath, outputPath);
  return withWriter(output,()=>writeReport(output));
}

async function writeReport(output:string) {
  const [graph, risks] = await Promise.all([
    readFile(resolve(output, "graph.json"), "utf8").then((value) => JSON.parse(value) as ArchitectureGraph),
    readFile(resolve(output, "risks.json"), "utf8").then((value) => JSON.parse(value) as ArchitectureRisk[]),
  ]);
  const report = generateReport(graph, risks);
  await publish(output, stage=>writeFile(resolve(stage, "report.md"), report));
  return resolve(output, "report.md");
}

export async function mergeRuntimeTrace(
  projectPath: string,
  outputPath = ".atlas",
  inputPath?: string,
): Promise<ScanResult> {
  const projectRoot = resolve(projectPath);
  const output = resolve(projectRoot, outputPath);
  const trace = resolve(projectRoot, inputPath ?? `${outputPath}/runtime.jsonl`);
  return withWriter(output,()=>mergeBatch(output,trace));
}

async function mergeBatch(output:string, trace:string):Promise<ScanResult> {
  const [graph, metadata, risks, events] = await Promise.all([
    readFile(resolve(output, "graph.json"), "utf8").then((value) => JSON.parse(value) as ArchitectureGraph),
    readFile(resolve(output, "metadata.json"), "utf8").then((value) => JSON.parse(value) as ScanMetadata),
    readFile(resolve(output, "risks.json"), "utf8").then((value) => JSON.parse(value) as ArchitectureRisk[]),
    readRuntimeEvents(trace),
  ]);
  const runtimeFingerprint = fingerprintRuntimeEvents(events);
  if (!events.length) throw new Error(`No runtime observations found in ${trace}`);
  if (metadata.runtimeFingerprint === runtimeFingerprint) return { graph, metadata, risks, outputPath: output };
  // A JSONL file is a complete batch. Replacing it must also remove old observations.
  const cache = resolve(output, "cache");
  const staticPath = resolve(cache, "graph.static.json");
  const raw = metadata.runtimeFingerprint ? await readFile(staticPath, "utf8") : JSON.stringify(graph);
  const staticFingerprint = createHash("sha256").update(raw).digest("hex");
  if (metadata.runtimeFingerprint && staticFingerprint !== metadata.staticFingerprint) {
    throw new Error("Invalid static graph. Run atlas scan --no-cache before importing observations.");
  }
  const original = metadata.runtimeFingerprint ? JSON.parse(raw) as ArchitectureGraph : graph;
  if (original.version !== metadata.version || original.workspace?.revision !== graph.workspace?.revision ||
      (graph.workspace && graph.workspace.revision !== metadata.inputFingerprint)) {
    throw new Error("Incompatible runtime snapshot. Run atlas scan first.");
  }
  const mergedGraph = mergeRuntimeEvidence(original, events);
  if (!metadata.runtimeFingerprint) {
    await mkdir(cache, {recursive:true});
    await writeFile(staticPath, raw);
  }
  const mergedMetadata: ScanMetadata = {
    ...metadata,
    runtimeEvents: events.reduce((total, event) => total + Math.max(1, event.count ?? 1), 0),
    runtimeMergedAt: new Date().toISOString(),
    runtimeFingerprint, staticFingerprint,
  };
  await writeOutputs(output, mergedGraph, mergedMetadata, risks);
  return { graph: mergedGraph, metadata: mergedMetadata, risks, outputPath: output };
}

function addFileHierarchy(builder: GraphBuilder, projectRoot: string, files: string[]) {
  const folders = new Set<string>();
  for (const file of files) {
    let folder = dirname(file).replaceAll("\\", "/");
    while (folder !== "." && folder !== "/") { folders.add(folder); folder = dirname(folder).replaceAll("\\", "/"); }
  }
  for (const folder of [...folders].sort()) builder.addNode({ id: `folder:${folder}`, type: "folder", label: folder, name: basename(folder), file: folder, source: "static_analysis", confidence: 1 });
  for (const folder of folders) {
    const parent = dirname(folder).replaceAll("\\", "/");
    builder.addEdge({ from: parent === "." ? "project:root" : `folder:${parent}`, to: `folder:${folder}`, type: "contains", source: "static_analysis", confidence: 1 });
  }
  for (const file of files) {
    const folder = dirname(file).replaceAll("\\", "/");
    builder.addEdge({ from: folder === "." ? "project:root" : `folder:${folder}`, to: `file:${file}`, type: "contains", source: "static_analysis", confidence: 1 });
  }
  void projectRoot;
}

function languageFor(extension: string): string {
  if (extension === ".go") return "go";
  if (extension === ".ts" || extension === ".tsx") return "typescript";
  if (extension === ".jsx" || extension === ".js") return "javascript";
  if (extension === ".json") return "json";
  if (extension === ".prisma") return "prisma";
  return "config";
}

async function readJson(path: string): Promise<Record<string, unknown> | null> {
  try { return JSON.parse(await readFile(path, "utf8")); } catch { return null; }
}

function fingerprintRuntimeEvents(events: import("./core/types.js").RuntimeTraceEvent[]): string {
  return createHash("sha256").update(JSON.stringify(events)).digest("hex");
}

async function loadCachedAnalysis(
  outputPath: string,
  inputFingerprint: string,
): Promise<{ graph: ArchitectureGraph; metadata: ScanMetadata; risks: ArchitectureRisk[] } | null> {
  try {
    const [graph, metadata, risks] = await Promise.all([
      readFile(resolve(outputPath, "graph.json"), "utf8").then((value) => JSON.parse(value) as ArchitectureGraph),
      readFile(resolve(outputPath, "metadata.json"), "utf8").then((value) => JSON.parse(value) as ScanMetadata),
      readFile(resolve(outputPath, "risks.json"), "utf8").then((value) => JSON.parse(value) as ArchitectureRisk[]),
    ]);
    if (graph.formatVersion !== 1 || graph.version !== metadata.version || metadata.analysisCacheVersion !== ANALYSIS_CACHE_VERSION || metadata.inputFingerprint !== inputFingerprint) return null;
    if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges) || !Array.isArray(risks)) return null;
    return { graph, metadata, risks };
  } catch {
    return null;
  }
}

export { requestAdvice, type RequestAdvice } from "./core/request-advice.js";
