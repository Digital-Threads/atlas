export const graphNodeTypes = [
  "project", "folder", "file", "package", "module", "controller", "service",
  "provider", "repository", "use_case", "port", "adapter", "entity", "dto", "method", "function", "route", "unresolved_operation",
  "graphql_operation", "rpc_contract", "rpc_field", "guard", "pipe", "interceptor", "middleware", "decorator", "database",
  "table", "column", "model", "environment_variable", "external_api",
  "message_broker", "message_topic", "queue", "processor",
  "schema", "index", "constraint", "migration", "materialized_view",
  "scheduled_job", "workflow", "pipeline_job", "build_stage", "container_image",
  "container", "deployment", "infrastructure_service", "ingress", "config_map",
  "secret", "environment", "config", "test", "library", "risk",
] as const;

export const graphEdgeTypes = [
  "contains", "imports", "exports", "declares", "provides", "injects", "implements", "calls",
  "uses", "reads", "writes", "handles", "depends_on", "decorates", "validates",
  "returns", "references", "connects_to", "tests", "has_method", "has_column",
  "publishes_to", "delivers_to", "enqueues", "processes",
  "creates", "alters", "drops", "indexes", "schedules", "triggers", "builds",
  "publishes", "deploys", "exposes", "configures", "runs_in", "targets",
] as const;

export type GraphNodeType = (typeof graphNodeTypes)[number];
export type GraphEdgeType = (typeof graphEdgeTypes)[number];
export type GraphSourceType =
  | "static_analysis"
  | "ast"
  | "config"
  | "package_json"
  | "heuristic"
  | "runtime"
  | "manual";

export interface SourceLocation {
  file: string;
  startLine?: number;
  endLine?: number;
}

export type ModuleIssue = {
  file:string;
  line:number;
  field:"module"|"middleware"|"controllers"|"providers"|"imports"|"exports";
  reason:"dynamic"|"conditional"|"ambiguous"|"unresolved"|"external"|"factory"|"cycle";
  name?:string;
};

export type HandlerFact = {
  sourceMethod?:string;
  scope:"application"|"module"|"controller"|"handler"|"parameter";
  kind:"middleware"|"guard"|"pipe"|"interceptor"|"filter"|"return"|"throw"|"status"|"response";
  file:string;
  line:number;
  name?:string;
  conditional?:boolean;
};

export interface MethodBinding extends SourceLocation {
  token:string;
  implementation:string;
  strategy:"useClass"|"useExisting"|"useFactory";
}

export interface MethodGap {
  kind: "external" | "interface" | "abstract" | "preview" | "unresolved" | "ambiguous" | "binding" | "dynamic" | "accessor" | "collection";
  file?:string;
  startLine?:number;
  package?:string;
}

export type DataFields=Partial<Record<"where"|"select"|"data"|"input"|"result",string[]>>;

export type IntegrationSite = {
  module:string; symbol:string; line:number; version?:string;
} & ({kind:"client"; operation:string; created:number} | {kind:"send"|"receive"});

export type CodeRule = {
  kind:"branch"|"state"|"access";
  guardLine?:number;
  line:[number,number];yes?:[number,number];no?:[number,number];
};

export interface GraphNode {
  id: string;
  type: GraphNodeType;
  label: string;
  name?: string;
  file?: string;
  language?: string;
  framework?: string;
  sourceLocation?: SourceLocation;
  confidence?: number;
  source?: GraphSourceType;
  metadata?: Record<string, unknown>;
}

export interface GraphEdge {
  id: string;
  from: string;
  to: string;
  type: GraphEdgeType;
  label?: string;
  confidence?: number;
  source?: GraphSourceType;
  metadata?: Record<string, unknown>;
}

export interface DetectedStack {
  name: string;
  confidence: number;
  evidence: string[];
}

export interface GraphStats {
  totalNodes: number;
  totalEdges: number;
  byNodeType: Partial<Record<GraphNodeType, number>>;
  byEdgeType: Partial<Record<GraphEdgeType, number>>;
}

export interface GrpcConstant extends SourceLocation {
  name:string; service:string; startLine:number;
  specifier?:string;
  controller?:{name:string; methods:string[]; line:number};
}

export interface GrpcClientRegistration extends SourceLocation {
  app:string;
  client:string;
  packages:string[];
  variables:string[];
  addressShape?:string;
  factory?:string;
}

export interface WorkspaceLink {
  grpcClients?:GrpcClientRegistration[];
  automatic?:{
    module:string;token:string;method:string;decorator?:boolean;listener:SourceLocation;
    senderEvidence?:SourceLocation & {label:string};
    otherDeclarations?:(SourceLocation & {label:string})[];
  };
  review?: {
    from:string[]; configured:string[]; possibleEntries:string[]; importHint?:string; serviceImport?:{module:string;name:string};
    deployment?:{
      variable:string;sites:SourceLocation[];project?:string;commit?:string;
      state:"outside"|"no_source"|"missing_method"|"candidate"|"uncertain";
      collection?:WorkspaceLink["collection"];
    };
    protoFiles?:Record<string,"same"|"different">;
    factories?:{client:string;servers:Record<string,string>};
    suffix?:string; dynamic?:boolean; operation?:string;
  };
  applications?: {from:string; to:string; fromApps?:never} | {from?:never;fromApps:string[];to:string};
  serviceDeclaration?: GrpcConstant;
  handlerDeclaration?: GrpcConstant;
  id: string;
  source: string;
  destination?: string;
  client: string;
  protocol: "http" | "grpc" | "graphql" | "kafka" | "nats" | "bull" | "outbox";
  outbox?: { store:string; groups:string[]; transport:string; cluster:string };
  externalScope?: string;
  dynamicPath?: boolean;
  addressConflict?: { entry:string; handler:string; site:SourceLocation; operation:string };
  addressPath?: {base:string; suffix:string; path:string};
  transportSite?: SourceLocation;
  transportMethod?: string;
  collection?: {slug:string; route:SourceLocation; registration:SourceLocation; schema:SourceLocation};
  rewrite?: { from:string; to:string; path:string };
  channel?: {
    id:string; cluster:string; group:string; replicas?:number; pattern:string;
    environment?:string; prefix?:string; prefixVariable?:string;
    mismatch?:{field:"transport"|"environment"|"cluster"|"prefix"|"pattern"|"queue"|"job";expected:string;actual:string};
    candidate?:{id:string;site:SourceLocation};
  };
  operation: string;
  entry?: string;
  endpoint?: string;
  candidates?: string[];
  observations?:number;
  status: "linked" | "unresolved" | "ambiguous" | "external" | "incompatible";
  reason?: string;
  caller: string;
  configuration?: SourceLocation & {
    key:string;
    inCaller?:boolean;
    variable?:string;
    definition?:SourceLocation;
  };
  handler?: string;
  site: SourceLocation;
  server?: SourceLocation;
  contract?: SourceLocation & {
    id: string; version?: string; installed?: string;
    client?: SourceLocation & {version:string};
    packageVersion?: string;
    comparison?: "identical" | "different" | "unknown" | "client_only";
  };
}

export type LinkProposal = {
  from:string; client:string; calls:string[];
  kind:"domain";
} | {
  from:string; client:string; calls:string[];
  kind:"route"; target:string; basePath:string; entry:string; variable:string; sites:SourceLocation[];
};

export interface WorkspaceSnapshot {
  proposals?: LinkProposal[];
  localRules?: {bindings:number; channels:number; skipped:number; ignored?:{kind:"bindings"|"channels";number:number;reason:"unselected"|"moved"}[]};
  discovered?: number;
  discovery?: {unselected:string[]; unrecognized:string[]; ignored:number};
  id: string;
  environment: string;
  revision: string;
  projects: Array<{
    id: string; directory?:string; role?: string; revision?: string; commit?: string; version?: string; available: boolean;
    applications: string[]; files: number; routes: number;
  }>;
  links: WorkspaceLink[];
  unmatchedRuntime?: Array<{from:string;to:string;type:GraphEdgeType;count:number}>;
  packages: Array<{ consumer: string; provider: string; name: string; requested: string; version: string;
    installed?: string; lockfile?:"bun.lock"; staleNpm?:string; packageVersion?: string; fingerprint?:string; status: "match" | "mismatch" | "conflict" | "unknown"; resolved: number; candidates: number }>;
  issues: string[];
}

export interface ArchitectureGraph {
  runtimePaths?: {parent:number; edge:string; count:number; test?:boolean}[];
  formatVersion?: number;
  workspace?: WorkspaceSnapshot;
  version: string;
  project: {
    name: string;
    root: string;
    detectedStacks: string[];
    createdAt: string;
  };
  nodes: GraphNode[];
  edges: GraphEdge[];
  stats: GraphStats;
  unresolvedEdges?: Array<Pick<GraphEdge, "from" | "type" | "to" | "label"> & { missing: string[] }>;
}

export interface ScannedFile {
  absolutePath: string;
  path: string;
  extension: string;
  size: number;
  hash?: string;
  lastModified: string;
  changedAtMs?: number;
}

export interface ScanMetadata {
  version: string;
  projectName: string;
  projectRoot: string;
  scanStartedAt: string;
  scanFinishedAt: string;
  durationMs: number;
  filesScanned: number;
  filesIgnored: number;
  filesHashed?: number;
  filesReused?: number;
  cacheHit?: boolean;
  inputFingerprint?: string;
  analysisCacheVersion?: number;
  workspaceCacheVersion?: number;
  workspaceEnvironment?:string;
  linkInputs?:Record<string,string>;
  reusedLinks?:number;
  viewerFingerprint?: string;
  runtimeEvents?: number;
  runtimeMergedAt?: string;
  runtimeFingerprint?: string;
  staticFingerprint?: string;
  detectedStacks: DetectedStack[];
}

export type RiskSeverity = "low" | "medium" | "high" | "critical";

export interface ArchitectureRisk {
  id: string;
  type: string;
  severity: RiskSeverity;
  title: string;
  description: string;
  recommendation: string;
  nodeId?: string;
  file?: string;
  metadata?: Record<string, unknown>;
}

export interface GraphSubgraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface GraphSearchResult {
  node: GraphNode;
  score: number;
  matches: string[];
}

export type ScanProgressStage =
  | "scan_files"
  | "detect_stack"
  | "parse_architecture"
  | "build_graph"
  | "detect_risks"
  | "write_outputs";

export interface ScanProgress {
  stage: ScanProgressStage;
  message: string;
}

export interface ScanOptions {
  discoveryRoot?:string;
  ignore?: string[];
  projectPath: string;
  outputPath?: string;
  incremental?: boolean;
  debug?: boolean;
  onProgress?: (progress: ScanProgress) => void;
}

export interface ScanResult {
  graph: ArchitectureGraph;
  metadata: ScanMetadata;
  risks: ArchitectureRisk[];
  outputPath: string;
}

export interface RuntimeTraceNode {
  id: string;
  type: GraphNodeType;
  label?: string;
  file?: string;
}

export interface RuntimeTraceEvent {
  span?: {snapshot:string; traceId:string; id:string; parentId?:string};
  schemaVersion?: 1;
  workspaceRevision?: string;
  label?: string;
  from: string;
  to: string;
  type: GraphEdgeType;
  timestamp?: string;
  count?: number;
  durationMs?: number;
  fromNode?: RuntimeTraceNode;
  toNode?: RuntimeTraceNode;
  metadata?: Record<string, unknown>;
}
