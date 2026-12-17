import { historyTableId, migrationFacts } from "./data-history.js";
import { clientIndexes, apiDeclarations, type ApiDeclaration, type ClientIndex } from "./client.js";
import type { TransactionScope } from "./transactions.js";
import { isEffect } from "./request-effects.js";
import type { IntegrationSite, DataFields, CodeRule, ArchitectureGraph, GraphEdge, GraphNode, MethodBinding, MethodGap, HandlerFact, WorkspaceLink } from "./types.js";

export type FlowEvidence = {
  kind: "source" | "inferred";
  rule: string;
  file: string;
  lines: [number, number];
  owner: string;
};

export type UnresolvedCall = {line:number; expression:string; reason:"dynamic"|"receiver"};
export type StepGuard = {kind:"present" | "then" | "else" | "continue" | "loop" | "join" | "try"; line:number; offset?:number};
type CallSite = {
  fields?:DataFields;
  parallelGroup?: number;
  guards?: StepGuard[];
  file: string;
  startLine: number;
  endLine: number;
  offset: number;
  context: string[];
  awaited: boolean;
};

type Action = {
  contract?: { result?:string; declared?:boolean; lifecycle?:HandlerFact[]; checks:string[]; inputs:string[] };
  gap?:MethodGap;
  binding?:MethodBinding;
  conditionalRegistration?:boolean;
  registrationSites?:{file:string;line:number}[];
  edgeIds: string[];
  target: string;
  label: string;
  kind: "call" | "read" | "write" | "external" | "config" | "publish";
  site: CallSite;
  rule: string;
  inferred?: boolean;
  operation?: string;
  remote?: WorkspaceLink;
  observations?: number;
  subscriptions?: string[];
};

export type FlowStep = Omit<Action, "site" | "kind"> & {
  kind: Action["kind"] | "entry" | "handler";
  id: string;
  parent?: number;
  fields?:DataFields;
  unresolvedCalls?: UnresolvedCall[];
  pathObservations?: number;
  actionIndex?: number;
  branch?: "callback" | "catch";
  order: "source" | "unknown" | "parallel";
  condition?: string;
  cycle?: boolean;
  parallelGroup?: number;
  guards?: StepGuard[];
  awaited?: boolean;
  evidence: FlowEvidence[];
};

type Route = {
  type?: "route" | "unresolved_operation" | "graphql_operation";
  trigger?: {type:"scheduled_job"|"queue"|"message_topic"|"grpc"|"contract"; schedule?:string; disabled?:boolean; uncertain?:boolean};
  project?: string;
  id: string;
  label: string;
  constraints?: string[];
  addressUnknown?: boolean;
  unknownConstraint?: boolean;
  contractCandidate?: { label: string; version: string; provider: string; source: { file: string; startLine: number } };
  contractSource?: { file: string; startLine: number; endLine: number };
  app?: { id: string; name: string; file: string; line: number; prefixUnknown?: boolean };
  handlers: Action[];
};
export interface RequestIndex {
  reviewMethods?:Record<string,{label:string;file:string;line:number}>;
  insertMigrations?:Record<string,number>;
  clients?:ClientIndex[];
  apiDeclarations?:ApiDeclaration[];
  protocols?:{id:string;name:string;file:string;line:number}[];
  runtimePaths?: ArchitectureGraph["runtimePaths"];
  project: string;
  snapshot: string;
  workspace?: ArchitectureGraph["workspace"];
  routes: Route[];
  background?: Route[];
  methods: Record<string, { unresolvedCalls?:UnresolvedCall[]; integrations?:IntegrationSite[]; rules?:CodeRule[]; file: string; line: number; code: string; helper?:true; transactions?:TransactionScope[]; actions: Action[] }>;
}

export interface RequestFlow {
  status: "complete" | "partial" | "ambiguous" | "not_found";
  steps: FlowStep[];
  warnings: string[];
}

export function matchRequestRoutes(index: RequestIndex, text: string, appId?: string | null, project?: string) {
  const query = text.trim().toLowerCase();
  const exact: Route[] = [];
  const related: Route[] = [];
  for (const route of index.routes) {
    if (project && route.project !== project) continue;
    if (appId !== undefined && (route.app?.id ?? (appId === "?" ? "?" : null)) !== appId) continue;
    if (route.id === text || route.label.toLowerCase() === query) {
      exact.push(route);
    } else if ([route.label, route.id, route.app?.name, route.app?.file, ...route.constraints ?? [], ...route.handlers.map(h => h.label)]
      .some(field => field?.toLowerCase().includes(query))) {
      related.push(route);
    }
  }
  return { exact, related };
}

function positions(edge: GraphEdge): CallSite[] {
  const sites = edge.metadata?.callSites;
  if (Array.isArray(sites)) return sites;
  const evidence = edge.metadata?.evidence;
  if (!evidence || typeof evidence !== "object" || !("file" in evidence) || !("startLine" in evidence)) return [];
  const { file, startLine } = evidence;
  if (typeof file !== "string" || typeof startLine !== "number") return [];
  return [{ file, startLine, endLine: startLine, offset: 0, context: [], awaited: false }];
}

// This projection contains neither absolute project paths nor unrelated source files.
// Expanding paths lazily avoids serializing a copy of each shared subtree per route.
export function buildRequestIndex(graph: ArchitectureGraph): RequestIndex {
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const versions=new Map<string,string>();
  for(const node of graph.nodes)if(node.type==="library" && typeof node.metadata?.version==="string") {
    versions.set((node.metadata.projectId??"")+"|"+node.label,node.metadata.version);
  }
  const outgoing = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    const edges = outgoing.get(edge.from) ?? [];
    edges.push(edge);
    outgoing.set(edge.from, edges);
  }
  // A listener can have an ordinary delivery edge while its entire controller
  // is enabled conditionally. Do not infer this from imports or injection.
  const optional=new Map<string,NonNullable<Action["registrationSites"]>>();
  const unconditional=new Set<string>();
  for (const edge of graph.edges) {
    if (nodes.get(edge.from)?.type!=="module") continue;
    if (edge.type==="contains" || edge.type==="provides") unconditional.add(edge.to);
    if (edge.type!=="references" || edge.metadata?.conditional!==true) continue;
    const evidence=edge.metadata.evidence as {file?:string;startLine?:number}|undefined;
    const sites=optional.get(edge.to) ?? [];
    if(evidence?.file && evidence.startLine) sites.push({file:evidence.file,line:evidence.startLine});
    optional.set(edge.to,sites);
  }
  const conditionalMethods=new Map<string,NonNullable<Action["registrationSites"]>>();
  for (const [owner,sites] of optional) {
    if (unconditional.has(owner)) continue;
    for (const edge of outgoing.get(owner) ?? []) if(edge.type==="has_method") conditionalMethods.set(edge.to,sites);
  }
  const routes: Route[] = [];
  const background: Route[] = [];
  const methods: RequestIndex["methods"] = Object.create(null);
  const pending: string[] = [];

  function actions(owner: GraphNode, trigger = false): Action[] {
    const result: Action[] = [];
    for (const edge of outgoing.get(owner.id) ?? []) {
      const target = nodes.get(edge.to);
      if (!target) continue;
      const remote = edge.metadata?.workspaceLink as WorkspaceLink | undefined;
      if (remote?.status === "linked" && edge.type === "connects_to") continue;
      const kind = trigger ? (target.type==="method" && ["schedules","delivers_to"].includes(edge.type) ? "call" : undefined)
        : actionKind(edge, target);
      if (!kind) continue;
      const sites = [...positions(edge)];
      if (trigger && !sites.length && target.sourceLocation?.startLine) {
        const {file,startLine}=target.sourceLocation;
        sites.push({file,startLine,endLine:startLine,offset:0,context:[],awaited:false});
      }
      if (!sites.length) continue;
      // Attach only effects attributed to this ORM expression. Never follow schema
      // references or borrow table relations from another injected repository.
      const effects = kind === "call" && target.metadata?.databaseOperation
        ? (outgoing.get(target.id) ?? []).filter(e => (e.type === "reads" || e.type === "writes") &&
            e.metadata?.orm === edge.metadata?.orm)
        : [];
      const effect = effects.length === 1 ? effects[0] : undefined;
      const subject = effect ? nodes.get(effect.to) : target;
      if (!subject) continue;
      let gap:MethodGap|undefined;
      if (kind==="call" && !effect) {
        gap=edge.metadata?.methodGap as MethodGap|undefined;
        if (!gap && target.metadata?.declarationOnly) gap={kind:"abstract",...target.sourceLocation};
        if (!gap && !target.sourceLocation?.startLine) gap={kind:"unresolved"};
        if (!gap && !target.metadata?.sourcePreview) gap={kind:"preview",...target.sourceLocation};
        if (!gap || gap.kind==="preview") pending.push(target.id);
      }
      const related = (type: GraphEdge["type"]) => (outgoing.get(target.id) ?? [])
        .flatMap(e => e.type === type ? nodes.get(e.to)?.label ?? [] : []);
      const resultType = target.metadata?.returnType;
      const contract = edge.type === "handles" || trigger ? {
        lifecycle:(trigger ? target.metadata?.handlerLifecycle : edge.metadata?.lifecycle) as HandlerFact[]|undefined,
        declared:target.metadata?.returnDeclared===true,
        result: typeof resultType === "string" && !["any","unknown"].includes(resultType) ? resultType : undefined,
        checks: related("decorates"), inputs: related("validates"),
      } : undefined;
      const registrationSites=trigger || remote || edge.type==="handles" ? conditionalMethods.get(target.id) : undefined;
      for (const site of sites) {
        result.push({
          contract, conditionalRegistration:!!registrationSites || trigger && edge.metadata?.conditional===true || undefined,
          registrationSites, edgeIds: effect ? [edge.id, effect.id] : [edge.id],
          target: subject.id, label: subject.label, gap,
          binding:edge.metadata?.methodBinding as MethodBinding|undefined,
          kind: effect ? (effect.type === "reads" ? "read" : "write") : kind,
          subscriptions: edge.metadata?.subscriptions as string[] | undefined,
          observations: !effect && sites.length===1 && typeof edge.metadata?.runtimeObservations === "number" ? edge.metadata.runtimeObservations : undefined,
          site, remote:remote && sites.length>1 ? {...remote, site:{file:site.file,startLine:site.startLine,endLine:site.endLine}} : remote, rule: target.type==="function" ? "function" : String(edge.metadata?.orm ?? edge.metadata?.client ?? edge.type),
          inferred: !!remote?.automatic || !!effect || kind === "read" || kind === "write" || edge.source === "heuristic",
          operation: effect ? target.label : typeof edge.metadata?.operation === "string" ? edge.metadata.operation : undefined,
        });
      }
    }
    return result.sort((a, b) => a.site.startLine - b.site.startLine || a.site.offset - b.site.offset);
  }

  for (const node of graph.nodes) {
    const rpc=(node.metadata?.grpc ?? node.metadata?.grpcFactory ?? node.metadata?.inferredGrpc) as {service:string;rpc:string;line:number}|undefined;
    const receiver=(node.metadata?.integrations as IntegrationSite[]|undefined)?.find(s=>s.kind==="receive");
    if (node.type==="method" && (rpc || receiver) && node.sourceLocation) {
      pending.push(node.id);
      const result=node.metadata?.returnType;
      background.push({id:node.id,label:rpc ? rpc.service+"."+rpc.rpc : receiver!.symbol,trigger:{type:rpc?"grpc":"contract"},
        project:typeof node.metadata?.projectId==="string" ? node.metadata.projectId : undefined,
        handlers:[{target:node.id,label:node.label,kind:"call",rule:node.metadata?.grpcFactory?"grpc.factory":node.metadata?.inferredGrpc?"grpc.inferred":rpc?"grpc.handler":"contract.handler",edgeIds:[],
          conditionalRegistration:conditionalMethods.has(node.id) || undefined,registrationSites:conditionalMethods.get(node.id),
          site:{file:node.sourceLocation.file,startLine:(rpc??receiver)!.line,endLine:(rpc??receiver)!.line,offset:0,context:[],awaited:false},
          contract:{checks:[],inputs:[],declared:node.metadata?.returnDeclared===true,
            result:typeof result==="string" && !["any","unknown"].includes(result) ? result : undefined,
            lifecycle:node.metadata?.handlerLifecycle as HandlerFact[]|undefined}}]});
      continue;
    }
    if (node.type==="scheduled_job" || node.type==="message_topic" || node.type==="queue") {
      // A queue can register the same handler for multiple jobs.
      // The call tree belongs to the method, independent of delivery keys.
      const handlers=Array.from(new Map(actions(node,true).map(h=>[h.target,h])).values());
      const meta=node.metadata;
      if (handlers.length) background.push({id:node.id,label:node.label,handlers,
        project:typeof meta?.projectId==="string" ? meta.projectId : undefined,
        trigger:{type:node.type,schedule:typeof meta?.expression==="string" ? meta.expression : undefined,
          disabled:meta?.disabled===true,uncertain:meta?.stateUnknown===true}});
      continue;
    }
    if (node.type !== "route" && node.type !== "unresolved_operation" && node.type !== "graphql_operation") continue;
    const meta = node.metadata ?? {};
    const constraints = [
      ...(Array.isArray(meta.hosts) ? meta.hosts : []),
      ...(Array.isArray(meta.versions) ? meta.versions.map(v => "v" + v) : []),
    ];
    routes.push({ id: node.id, type: node.type, label: node.label, project: typeof meta.projectId === "string" ? meta.projectId : undefined, app: meta.app as Route["app"], handlers: actions(node),
      constraints, addressUnknown: !!meta.addressUnknown, unknownConstraint: !!meta.unknownConstraint,
      contractCandidate: meta.contractCandidate as Route["contractCandidate"],
      contractSource: meta.contractSource as Route["contractSource"] });
  }
  while (pending.length) {
    const id = pending.pop()!;
    if (methods[id]) continue;
    const node = nodes.get(id);
    if (!node?.sourceLocation?.startLine) continue;
    const integrations=(node.metadata?.integrations as IntegrationSite[]|undefined)?.map(site=>{
      const pkg=site.module.split("/").slice(0,site.module.startsWith("@")?2:1).join("/");
      return {...site,version:versions.get((node.metadata?.projectId??"")+"|"+pkg)};
    });
    methods[id] = { unresolvedCalls:node.metadata?.unresolvedCalls as UnresolvedCall[]|undefined, integrations,rules:node.metadata?.rules as CodeRule[]|undefined, ...(node.type==="function" ? {helper:true} : {}), transactions:node.metadata?.transactions as TransactionScope[]|undefined, file: node.sourceLocation.file, line: node.sourceLocation.startLine,
      code: typeof node.metadata?.sourcePreview==="string" ? node.metadata.sourcePreview : "", actions: actions(node) };
  }
  const reviewMethods:NonNullable<RequestIndex["reviewMethods"]>=Object.create(null);
  for(const link of graph.workspace?.links??[]){
    if(link.protocol!=="grpc")continue;
    for(const id of link.review?.possibleEntries??[]){
      const n=nodes.get(id);
      if(n?.type!=="method" || !n.sourceLocation)continue;
      reviewMethods[id]={label:n.label,file:n.sourceLocation.file,
        line:Number(n.metadata?.implementationLine??n.sourceLocation.startLine)};
    }
  }
  const protocols=graph.nodes.flatMap(n=>n.type==="rpc_contract" && n.sourceLocation?.startLine ?
    [{id:n.id,name:n.label,file:n.sourceLocation.file,line:n.sourceLocation.startLine}]:[]);
  const inserts = new Map<string,number>();
  for (const node of graph.nodes) {
    if (node.type!=="migration") continue;
    const project=typeof node.metadata?.projectId==="string" ? node.metadata.projectId : undefined;
    const targets=new Set<string>();
    for (const op of migrationFacts(node)?.operations ?? []) {
      if (op.phase!=="up" || op.action!=="insert" || !op.table) continue;
      const id=historyTableId(project,op.table);
      if (nodes.get(id)?.type==="table") targets.add(id);
    }
    for (const id of targets) inserts.set(id,(inserts.get(id) ?? 0)+1);
  }
  return { reviewMethods:Object.keys(reviewMethods).length?reviewMethods:undefined, insertMigrations:inserts.size ? Object.fromEntries(inserts) : undefined,
    protocols:protocols.length?protocols:undefined, clients:clientIndexes(graph), apiDeclarations:apiDeclarations(graph), runtimePaths:graph.runtimePaths, project: graph.project.name, snapshot: graph.workspace?.revision ?? graph.project.createdAt, workspace: graph.workspace, routes, methods, ...(background.length ? {background} : {}) };
}

function actionKind(edge: GraphEdge, target: GraphNode): Action["kind"] | undefined {
  switch (edge.type) {
    case "handles": case "calls": return target.type === "method" || target.type==="function" ? "call" : undefined;
    case "connects_to": return target.type === "external_api" ? "external" : undefined;
    case "uses": return target.type === "environment_variable" ? "config" : undefined;
    case "publishes_to": case "enqueues": return "publish";
    case "reads": case "writes": return edge.metadata?.orm ? edge.type === "reads" ? "read" : "write" : undefined;
  }
}

// RequestIndex is an immutable snapshot. Keep the lookup out of its offline JSON.
const routeMaps = new WeakMap<RequestIndex,Map<string, Route>>();
export function requestEntry(index:RequestIndex, routeId:string) {
  let lookup = routeMaps.get(index);
  if (!lookup) {
    lookup = new Map([...index.routes,...index.background ?? []].map(route => [route.id, route]));
    routeMaps.set(index,lookup);
  }
  return lookup.get(routeId);
}

// Follow each step's real parent. Adjacency in the flat UI list may instead
// represent two siblings or alternative outcomes. A repeated site remains
// unattributed even when its parent and target are known.
const pathMaps=new WeakMap<RequestIndex,Map<string,number>>();
function annotatePaths(index:RequestIndex,steps:FlowStep[]) {
  const paths=index.runtimePaths;
  if (!paths?.length) return;
  let lookup=pathMaps.get(index);
  if (!lookup) {
    lookup=new Map(paths.map(({parent,edge},i)=>[parent+"/"+edge,i]));
    pathMaps.set(index,lookup);
  }
  const matched=new Map([[0,-1]]);
  for(const [i,step] of steps.entries()) {
    if (!step.observations || step.parent===undefined || step.edgeIds.length!==1) continue;
    const parent=matched.get(step.parent);
    if (parent===undefined) continue;
    const id=lookup.get(parent+"/"+step.edgeIds[0]);
    if (id===undefined) continue;
    matched.set(i,id);
    step.pathObservations=paths[id].count;
  }
}

export function requestFlow(index: RequestIndex, routeId: string, limit = 80, handlerId?: string, via?: readonly number[], effect = false): RequestFlow {
  const route = requestEntry(index,routeId);
  if ((effect && !via?.length) || via?.some(n=>!Number.isSafeInteger(n) || n<0))
    return {status:"not_found",steps:[],warnings:["missing_branch"]};
  const steps: FlowStep[] = [];
  const warnings = new Set<string>();
  if (!route) return { status: "not_found", steps, warnings: ["missing_route"] };
  const handlers = handlerId ? route.handlers.filter(h => h.target === handlerId) : route.handlers;
  if (handlers.length !== 1) return { status: handlers.length ? "ambiguous" : "partial",
    steps, warnings: [handlers.length ? "multiple_handlers" : "missing_handler"] };
  if (route.app?.prefixUnknown) warnings.add("unknown_prefix");
  if (route.addressUnknown) warnings.add("unknown_address");
  if (route.unknownConstraint) warnings.add("unknown_constraint");
  if (!route.trigger && !route.app && index.routes.some(r => r.app)) warnings.add("unknown_application");
  const handler = handlers[0];
  const evidence = (owner: string, site: CallSite, rule: string): FlowEvidence => ({
    kind: "source", owner, file: site.file, lines: [site.startLine, site.endLine], rule,
  });
  const registration=["go.handler","grpc.factory","grpc.inferred"].includes(handler.rule);
  const inferred=(handler.rule==="grpc.inferred" || handler.rule==="grpc.factory") || undefined;
  const entry = evidence(handler.target, handler.site, registration?handler.rule:route.trigger?.type ?? (/^Query |^Subscription |^Mutation /.test(route.label)
    ? "graphql.resolver" : route.contractSource ? "ts-rest.handler" : "nestjs.route"));
  steps.push({ id: route.trigger?.type==="grpc" || route.trigger?.type==="contract" ? route.trigger.type+":"+route.id : route.id, target: route.id, label: route.label, kind: "entry", order: "source",
    rule: entry.rule, inferred, evidence: [entry], edgeIds: [] });
  steps.push({ id: handler.target, target: handler.target, label: handler.label, kind: "handler", order: "source",
    conditionalRegistration:handler.conditionalRegistration, registrationSites:handler.registrationSites, contract:handler.contract, gap:handler.gap, observations: handler.observations, inferred, rule: registration?handler.rule:route.trigger ? "consumer" : entry.rule === "graphql.resolver" ? "resolver" : "handles", parent: 0, evidence: [entry], edgeIds: handler.edgeIds });

  const stack = new Set<string>();
  // A chosen callback retains only its ancestry, then resumes normal traversal.
  // Never silently include a sibling callback or mix it into the main flow.
  let reachedBranch = !via?.length;
  function expand(owner: string, parent: number, depth = 0) {
    const method = index.methods[owner];
    const gap=steps[parent].gap;
    if (gap || !method) {
      warnings.add("missing_source");
      steps[parent].gap ??= {kind:"unresolved"};
      if (!method || gap?.kind!=="preview") return;
    }
    if (method.unresolvedCalls?.length) {
      warnings.add("unresolved_call");
      steps[parent].unresolvedCalls=method.unresolvedCalls;
    }
    if (stack.has(owner)) { steps[parent].cycle = true; warnings.add("cycle"); return; }
    stack.add(owner);
    let prerequisite: string | undefined;
    const chosen = via?.[depth];
    for (const [actionIndex, { site, ...action }] of method.actions.entries()) {
      if (chosen !== undefined && chosen !== actionIndex) continue;
      if (steps.length >= limit) { warnings.add("limit"); break; }
      const branch = site.context.includes("catch") ? "catch" : site.context.includes("callback") ? "callback" : undefined;
      if (branch && chosen === undefined) {
        warnings.add("separate_branch");
        continue;
      }
      const endpoint=via?.length===depth+1;
      if (endpoint && (effect ? isEffect(method.actions[actionIndex]) : branch)) reachedBranch = true;
      const conditional = site.guards?.some(g=>g.kind!=="join" && g.kind!=="try");
      const order = branch ? "unknown" : site.context.includes("parallel") ? "parallel" : site.context.length || conditional ? "unknown" : "source";
      if (order !== "source") warnings.add("order");
      const source = evidence(owner, site, action.kind);
      if (action.remote && !["linked", "external"].includes(action.remote.status)) warnings.add("remote_gap");
      const next = steps.length;
      steps.push({ ...action, id: parent + "/" + action.edgeIds[0] + "@" + site.offset,
        parent, actionIndex, branch, order, fields:site.fields, awaited: site.awaited, condition: prerequisite, guards:site.guards, parallelGroup:site.parallelGroup,
        evidence: action.inferred ? [source, { ...source, kind: "inferred", rule: action.rule }] : [source] });
      if (action.kind === "call" && !(effect && endpoint)) expand(action.target, next, depth+1);
      if (site.awaited && !site.context.length && !site.guards?.some(g=>!["continue","join"].includes(g.kind))) {
        prerequisite = action.label;
      }
    }
    stack.delete(owner);
  }
  expand(handler.target, 1);
  if (!reachedBranch) return {status:"not_found",steps:[],warnings:["missing_branch"]};
  annotatePaths(index,steps);
  return { steps, status: warnings.size ? "partial" : "complete", warnings: [...warnings] };
}

export type StepChoice = { index:number; kind:"then"|"else"|"parallel" };

// Compare positions within one invocation, never just a line number. Two ifs
// or two Promise.all expressions can share a line in the same method.
export function requestChoices(steps:FlowStep[], index:number):StepChoice[] {
  const current=steps[index];
  if (!current || current.parent===undefined) return [];
  const siblings=steps.flatMap((s,i)=>s.parent===current.parent && s.evidence[0].owner===current.evidence[0].owner
    ? [{step:s,index:i}] : []);
  if(current.parallelGroup!==undefined) {
    const choices=siblings.filter(({step})=>step.parallelGroup===current.parallelGroup);
    if(choices.length>1) return choices.map(({index})=>({index,kind:"parallel"}));
  }
  for(const guard of [...current.guards ?? []].reverse()) {
    if (guard.offset===undefined || (guard.kind!=="then" && guard.kind!=="else")) continue;
    const choices:StepChoice[]=[];
    for(const {step,index} of siblings) {
      const arm=step.guards?.find(g=>g.offset===guard.offset);
      if (arm?.kind==="then" || arm?.kind==="else") choices.push({index,kind:arm.kind});
    }
    if (choices.some(c=>c.kind!==guard.kind)) return choices;
  }
  return [];
}

// A shared .proto shows the expected operation. Matching declarations alone
// cannot identify a running server or change an unresolved workspace link.
export function matchingContracts(index:RequestIndex,link:WorkspaceLink) {
  if(link.protocol!=="grpc" || link.status==="linked" || link.contract)return [];
  const name=link.operation.replace(/^\//,"").replaceAll("/",".").toLowerCase();
  if(!name.includes("."))return [];
  return index.protocols?.filter(p=>{
    const qualified=p.name.toLowerCase();
    return qualified===name || qualified.endsWith("."+name);
  })??[];
}
