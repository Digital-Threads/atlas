import { describeTest, testSites, type TestEvidence, type TestSite } from "./test-evidence.js";
import { searchFields } from "./search.js";
import { operationFacts, type OperationFacts } from "./infrastructure.js";
import { migrationFacts, clickHouseFacts, type MigrationFacts, type ClickHouseFacts } from "./data-history.js";
import { storageFacts, referenceFacts, type StorageFacts } from "./database.js";
import type { ArchitectureGraph, GraphEdgeType, GraphNodeType, WorkspaceLink, SourceLocation, ModuleIssue } from "./types.js";

export interface Item {
  grpc?:{service:string;rpc:string;line:number};
  moduleIssues?: ModuleIssue[];
  ops?: OperationFacts;
  storage?:StorageFacts;
  migration?: MigrationFacts;
  clickhouse?: ClickHouseFacts;
  id: string;
  type: GraphNodeType;
  label: string;
  name?: string;
  project?: string;
  schema?: { version?:string; tag?:number; output?:string };
  app?: string;
  appId?: string;
  cqrs?: string;
  file?: string;
  line?: number;
  severity?: string;
  risk?: { rule: string; count?: number; edgeId?: string };
  description?: string;
  detail?: string;
}
type RpcReference = NonNullable<WorkspaceLink["contract"]> & {
  caller:string; call:SourceLocation; operation:string; status:WorkspaceLink["status"]; reason?:string;
  reads:{field:string;line:number}[];
};
export interface Relation {
  rpc?:RpcReference;
  outbox?:string;
  delivery?:{group:string;replicas?:number;cluster?:string;job?:string;transport?:string};
  testSites?:TestSite[];
  reference?:ReturnType<typeof referenceFacts>;
  viaOrm?:boolean;
  id: string;
  from: string;
  to: string;
  type: GraphEdgeType;
  lines?: number[];
  job?: string;
  inferred?: boolean;
  conditional?: boolean;
  providerStrategy?: "useClass"|"useExisting"|"useFactory";
  declaration?: {environment?: string; example:boolean; required:boolean};
  detail?: string;
}
export interface Catalog {
  previewFiles?: Record<string,string>;
  stacks?: string[];
  projects?:string[];
  incomplete?: boolean;
  gaps?:{missing:number; unresolved:number; external:number; packages:number; issues:number};
  owners?: Record<string,{id:string; label:string; step:number}[]>;
  revision: string;
  nodes: Item[];
  edges: Relation[];
}

const str = (value: unknown) => typeof value === "string" ? value : undefined;
export function buildCatalog(graph: ArchitectureGraph): Catalog {
  const workspace=graph.workspace;
  const versions=new Map(workspace?.projects.map(p=>[p.id,p.version]));
  const gaps=workspace && {
    missing: workspace.projects.filter(p=>!p.available).length,
    unresolved: workspace.links.filter(l=>l.status!=="linked" && l.status!=="external").length,
    external: workspace.links.filter(l=>l.status==="external").length,
    packages: workspace.packages?.filter(p=>p.status!=="match").length ?? 0,
    issues: workspace.issues.length,
  };
  return {
    stacks: graph.project.detectedStacks,
    projects:graph.workspace?.projects.filter(p=>p.available).map(p=>p.id),
    gaps,
    incomplete: gaps && Object.values(gaps).some(Boolean),
    revision: graph.workspace?.revision ?? graph.project.createdAt,
    nodes: graph.nodes.map(n => {
      const m = n.metadata ?? {};
      const evidence = m.evidence as { startLine?: number } | undefined;
      return {
        grpc: n.type==="method" ? m.grpc as Item["grpc"] : undefined,
        moduleIssues: n.type==="module" ? m.moduleIssues as ModuleIssue[]|undefined : undefined,
        schema: n.type==="rpc_field" || n.type==="rpc_contract" ? {
          version: m.installed ? undefined : versions.get(String(m.projectId)),
          tag:typeof m.tag==="number" ? m.tag : undefined,output:str(m.output)} : undefined,
        cqrs: str(m.cqrsType), ops: operationFacts(n), migration: migrationFacts(n), clickhouse: clickHouseFacts(n),
        storage:storageFacts(n), ...searchFields(n),
        line: evidence?.startLine ?? n.sourceLocation?.startLine, severity: str(m.severity),
        risk: n.type === "risk" ? {
          rule: str(m.riskType) ?? "unknown", edgeId: str(m.edgeId),
          count: Array.isArray(m.parameters) ? m.parameters.length : typeof m.count === "number" ? m.count : undefined,
        } : undefined,
        description: n.type === "risk" ? str(m.description) : undefined,
        detail: str(m.recommendation ?? m.expression ?? m.rpc ?? m.transport ?? m.dataType ?? m.returnType),
      };
    }),
    edges: graph.edges.map(e => {
      const m = e.metadata ?? {};
      const sites = Array.isArray(m.callSites) ? m.callSites : m.evidence ? [m.evidence] : [];
      const lines = sites.flatMap(site => typeof site?.startLine === "number" ? [site.startLine] : []);
      const viaOrm=(e.type==="reads" || e.type==="writes") && !!m.orm && !!m.via && !lines.length;
      const link=e.type==="calls" ? m.workspaceLink as WorkspaceLink|undefined : undefined;
      const rpc = link?.contract ? {...link.contract,operation:link.operation,caller:link.caller,call:link.site,
        status:link.status,reason:link.reason,reads:[]} :
        e.type==="references" && m.rpc && typeof m.rpc==="object" ? m.rpc as RpcReference : undefined;
      return {
        rpc,
        outbox:e.type==="references" ? str(m.outbox) : undefined,
        delivery:e.type==="delivers_to" && typeof m.group==="string" ? {group:m.group,cluster:str(m.cluster),
          job:str(m.job),transport:str(m.transport),replicas:typeof m.replicas==="number" ? m.replicas : undefined} : undefined,
        testSites:testSites(e), viaOrm:viaOrm || undefined, reference:referenceFacts(e), id: e.id, type: e.type, from: e.from, to: e.to, job:str(m.job), lines: lines.length ? lines : undefined,
        conditional:m.conditional===true || undefined,
        providerStrategy:e.type==="references" && (m.providerStrategy==="useClass" || m.providerStrategy==="useExisting" || m.providerStrategy==="useFactory") ?
          m.providerStrategy : undefined,
        declaration:e.type==="declares" && typeof m.example==="boolean" ?
          {environment:str(m.environment),example:m.example,required:m.required===true} : undefined,
        inferred: !!m.configured || !!m.orm || e.source === "heuristic" || undefined,
        detail: Array.isArray(m.sourceColumns) ? m.sourceColumns.join(", ") : str(m.group ?? m.job ?? m.relationshipKey) };
    }),
  };
}

// The CLI consumes the same index synchronously. The viewer can yield between
// batches on a large snapshot, without exposing a partially built result.
export function* catalogIndexSteps(catalog: Catalog) {
  const nodes = new Map<string,Item>();
  const incoming = new Map<string, Relation[]>();
  const outgoing = new Map<string, Relation[]>();
  let count=0;
  for (const node of catalog.nodes) {
    nodes.set(node.id,node);
    if (++count % 4096 === 0) yield;
  }
  for (const edge of catalog.edges) {
    const before = incoming.get(edge.to);
    const after = outgoing.get(edge.from);
    if (before) before.push(edge);
    else incoming.set(edge.to,[edge]);
    if (after) after.push(edge);
    else outgoing.set(edge.from,[edge]);
    if (++count % 4096 === 0) yield;
  }
  return { ...catalog, nodes, incoming, outgoing };
}

export function indexCatalog(catalog: Catalog) {
  const steps = catalogIndexSteps(catalog);
  let part = steps.next();
  while (!part.done) part = steps.next();
  return part.value;
}
export type CatalogIndex = ReturnType<typeof indexCatalog>;
export type ImpactKind = "read" | "write" | "call" | "publish" | "receive" | "potential" | "field" | "operation";
export interface ImpactPath {
  contract?: Omit<RpcReference,"reads"> & {lines:number[]};
  delivery?:Relation["delivery"];
  outbox?:string;
  kind: ImpactKind;
  source: Item;
  edgeIds: string[];
  path: string[];
  inferred: boolean;
}
export interface ImpactOptions { depth?: number; limit?: number; project?: string }
export interface ImpactResult {
  revision: string;
  target?: Item;
  gaps?:Catalog["gaps"];
  status: "not_found" | "complete" | "partial";
  warnings: string[];
  paths: ImpactPath[];
  groups: {project?:string; kind:ImpactKind; count:number; entries:string[]}[];
  tests: (Item & { execution:"unverified"; evidence:(TestEvidence & { kinds:ImpactKind[] })[] })[];
  checks: { kind:ImpactKind; id:string; label:string }[];
  project?:string;
}
const entry = new Set<GraphNodeType>(["route", "graphql_operation", "unresolved_operation", "scheduled_job"]);
const technical = new Set<GraphEdgeType>(["calls", "handles", "triggers", "schedules", "connects_to", "delivers_to", "reads", "writes", "publishes_to", "enqueues"]);

// Walk backward along evidence-bearing relationships. Keep distinct paths to
// the same endpoint. Never interpret a foreign key as a call.
export function getImpact(index: CatalogIndex, id: string, options: ImpactOptions = {}): ImpactResult {
  const depth = Math.min(32, Math.max(1, options.depth ?? 12));
  const limit = Math.min(1000, Math.max(1, options.limit ?? 200));
  const target = index.nodes.get(id);
  const paths: ImpactPath[] = [];
  const warnings = new Set<string>();
  const tests = new Map<string,ImpactResult["tests"][number]>();
  const result: ImpactResult = { revision: index.revision, target, gaps:index.gaps, status: "not_found", warnings: [], paths, groups: [], tests: [], checks:[], project:options.project };
  if (!target) return {...result,warnings:["missing_target"]};
  const inScope = (n: Item) => !options.project || n.project === options.project;
  if (options.project && ![...index.nodes.values()].some(inScope)) return { ...result, warnings: ["unknown_project"] };
  if (index.incomplete) warnings.add("incomplete_workspace");
  if (target.type==="column" && !(index.incoming.get(id) ?? []).some(e=>e.type==="reads" || e.type==="writes")) {
    warnings.add("table_only");
  }
  const queue: ImpactPath[] = [{ kind: "call", path: [id], edgeIds: [], source: target, inferred: false }];
  const incoming = (key: string) => index.incoming.get(key) ?? [];
  const outgoing = (key: string) => index.outgoing.get(key) ?? [];
  const seenTests = new Set<string>();
  const addTests = (key:string,kind?:ImpactKind) => {
    if (seenTests.has(key+"|"+kind)) return;
    seenTests.add(key+"|"+kind);
    for (const e of incoming(key)) {
      if (e.type!=="tests") continue;
      const test = index.nodes.get(e.from);
      if (test?.type!=="test" || !inScope(test)) continue;
      const linked:ImpactResult["tests"][number] = tests.get(test.id) ?? {...test, execution:"unverified",evidence:[]};
      for (const site of e.testSites ?? [{basis:"unknown" as const}]) {
        const existing=linked.evidence.find(s=>s.edgeId===e.id && s.line===site.line && s.basis===site.basis);
        if (existing) {
          if (kind && existing.kinds.length && !existing.kinds.includes(kind)) existing.kinds.push(kind);
        } else linked.evidence.push({...site,edgeId:e.id,targetId:key,kinds:kind?[kind]:[]});
      }
      tests.set(test.id,linked);
    }
  };
  for (let i = 0; i < queue.length; i++) {
    const state = queue[i];
    const node = state.source;
    const initial = i === 0;
    addTests(node.id,initial ? undefined : state.kind);
    for (const e of incoming(node.id)) if (e.type === "has_method") addTests(e.from,initial ? undefined : state.kind);
    if (!initial && (entry.has(node.type) || state.kind === "receive")) continue;
    const next: Array<[Relation, string, ImpactKind]> = [];
    const job = node.type === "queue" && !initial
      ? outgoing(node.id).find(e => e.id === state.edgeIds[0] && e.type==="delivers_to")?.job : undefined;
    for (const edge of incoming(node.id)) {
      if (job && job!=="any" && (edge.type==="enqueues" || edge.type==="schedules") && edge.job!==job) continue;
      let kind = state.kind;
      if (node.type === "column" && edge.type === "has_column") kind = "potential";
      else if (node.type==="rpc_field" && edge.type==="references" && index.nodes.get(edge.from)?.type==="rpc_contract") kind="operation";
      else if (node.type==="rpc_contract" && edge.type==="references" && index.nodes.get(edge.from)?.type==="method") {
        if (edge.rpc?.status!=="linked") {
          kind="potential";
          warnings.add("contract_uncertain");
        } else if (target.type==="rpc_field" && edge.rpc.reads.some(read=>read.field===target.name)) kind="field";
        else kind="operation";
      }
      else if (edge.outbox && (initial || (state.kind==="publish" && target.label===edge.outbox))) kind="potential";
      else if (node.type === "file" && edge.type === "imports") kind = "potential";
      else if (node.type === "environment_variable" && edge.type === "uses") kind = "potential";
      else if (!technical.has(edge.type)) continue;
      else if (kind === "call") {
        if (edge.type === "reads") kind = "read";
        if (edge.type === "writes") kind = "write";
        if (edge.type === "enqueues" || edge.type === "publishes_to") kind = "publish";
      }
      next.push([edge, edge.from, kind]);
    }
    for (const edge of outgoing(node.id)) {
      if (initial && node.type === "risk" && edge.type === "references") next.push([edge,edge.to,"potential"]);
      if (initial && edge.type === "delivers_to") next.push([edge, edge.to, "receive"]);
      if (initial && node.type === "file" && edge.type === "declares") next.push([edge, edge.to, "potential"]);
      if ((initial || target.type === "file") && edge.type === "has_method") next.push([edge, edge.to, state.kind]);
    }
    for (const [edge, other, kind] of next) {
      if (state.edgeIds[0] === edge.id) continue;
      if (state.path.includes(other)) { warnings.add("cycle"); continue; }
      if (state.edgeIds.length >= depth) { warnings.add("depth"); continue; }
      if (queue.length >= limit * 10 + 1 || paths.length >= limit) { warnings.add("limit"); break; }
      const source = index.nodes.get(other);
      if (!source) { warnings.add("missing_source"); continue; }
      const item:ImpactPath = { kind, source, path: [other, ...state.path], edgeIds: [edge.id, ...state.edgeIds],
        inferred: state.inferred || !!edge.inferred || kind === "potential" };
      if (edge.rpc && !state.contract) {
        const {reads,...contract}=edge.rpc;
        const lines=target.type==="rpc_field" ? reads.filter(r=>r.field===target.name).map(r=>r.line) : [];
        item.contract={...contract,lines:[...new Set(lines)]};
        if (kind==="operation" && target.type==="rpc_field") item.inferred=true;
      } else if (state.contract) item.contract=state.contract;
      if (edge.delivery || state.delivery) item.delivery=edge.delivery ?? state.delivery;
      if (edge.outbox || state.outbox) item.outbox=edge.outbox ?? state.outbox;
      queue.push(item);
      // The declaration is part of the evidence chain, not a consuming service.
      if (inScope(source) && !(target.type==="rpc_field" && source.type==="rpc_contract")) paths.push(item);
    }
  }
  const groups = new Map<string,ImpactResult["groups"][number]>();
  const suggested=new Set<string>();
  for (const path of paths) {
    const {source,kind} = path;
    if ((entry.has(source.type) || kind==="receive") && !suggested.has(kind+"|"+source.id)) {
      suggested.add(kind+"|"+source.id);
      result.checks.push({id:source.id,label:source.label,kind});
    }
    const key = JSON.stringify([source.project,kind]);
    const group = groups.get(key) ?? {project:source.project, kind, count:0, entries:[] as string[]};
    group.count++;
    if ((entry.has(source.type) || kind==="receive") && !group.entries.includes(source.id)) group.entries.push(source.id);
    groups.set(key,group);
  }
  if (!result.checks.length) result.checks.push({id:target.id,label:target.label,kind:"potential"});
  const order:ImpactKind[]=["field","operation","read","write","call","receive","publish","potential"];
  const sorted=[...groups.values()].sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind));
  return { ...result, groups:sorted, tests: [...tests.values()], warnings: [...warnings], status: warnings.size ? "partial" : "complete" };
}

export function reviewImpact(result:ImpactResult, access?:string) {
  if (!access) return {tests:result.tests,checks:result.checks};
  const tests = result.tests.flatMap(t=>{
    const evidence=t.evidence.filter(e=>!e.kinds.length || e.kinds.some(k=>k===access));
    return evidence.length ? [{...t,evidence}] : [];
  });
  return {tests, checks:result.checks.filter(c=>c.kind===access)};
}

export const manualChecks:Record<ImpactKind,string> = {
  read:"Compare the returned data before and after the change.",
  write:"Verify persisted values and rollback on failure.",
  call:"Compare the response and error handling for this entry point.",
  receive:"Replay a sample in a test environment and check duplicate handling.",
  publish:"Compare the published payload with the subscriber contract.",
  field:"Verify handling of the changed field and its default value.",
  operation:"Check how this client maps the response, including indirect field access.",
  potential:"Inspect dynamic bindings and verify the affected behavior manually.",
};

export function impactMarkdown(result: ImpactResult, access?: string) {
  const {tests,checks}=reviewImpact(result,access);
  const quoted = (s: string) => "`" + s.replace(/[`\r\n]/g, " ") + "`";
  return [
    "# Atlas Impact", "", quoted(result.target?.id ?? "unknown"), quoted(result.revision), "",
    [result.status, ...result.warnings].join(" · "), "",
    ...(result.gaps && result.warnings.includes("incomplete_workspace") ?
      ["Workspace gaps · "+Object.entries(result.gaps).filter(([,n])=>n).map(([label,n])=>label+" "+n).join(" · "),""] : []),
    ...(result.project ? ["Project · "+quoted(result.project), ""] : []),
    ...(!result.paths.length ? ["No matching paths. Check dynamic bindings and external consumers manually.", ""] : []),
    ...result.groups.filter(g=>!access || access===g.kind).map(g =>
      "- " + (g.project ? quoted(g.project) + " · " : "") + g.kind + " · " + g.count + " paths · " + g.entries.length + " entry points"),
    "", "## Paths", "",
    ...result.paths.filter(p=>!access || access===p.kind).flatMap(p => {
      const rpc=p.contract;
      const channel=p.delivery;
      const lines=["- " + p.kind + (p.inferred ? " (inferred)" : "") + " · " + p.path.map(quoted).join(" → ")];
      if (rpc) lines.push("  - "+[quoted(rpc.operation),"lock "+(rpc.installed ?? "?"),"package "+(rpc.packageVersion ?? "?"),
        "source "+(rpc.version ?? "?"),rpc.comparison,rpc.reason,quoted(rpc.call.file),
        rpc.lines.length ? "field "+rpc.lines.map(l=>"L"+l).join(", ") : "call L"+rpc.call.startLine].filter(Boolean).join(" · "));
      if (channel) lines.push("  - "+[channel.transport,channel.cluster,channel.job,channel.group,
        "replicas "+(channel.replicas ?? "?"),"configured only"].filter(Boolean).join(" · "));
      if (p.outbox) lines.push("  - Outbox · "+quoted(p.outbox)+" · configured only");
      return lines;
    }),
    "", "## Related tests", "", "Static links only. Coverage and execution are unverified.", "",
    ...tests.flatMap(t=>t.evidence.map(site=>"- "+quoted(t.id)+" · "+describeTest(site,quoted(site.targetId)))),
    ...(!tests.length ? ["No matching tests in this scope."] : []),
    "", "## Suggested manual checks", "",
    ...checks.map(c=>"- [ ] "+c.kind+" · "+quoted(c.id)+" · "+quoted(c.label)+" · "+manualChecks[c.kind]), "",
  ].join("\n");
}
