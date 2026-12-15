import type { TransactionScope } from "./transactions.js";
import { isEffect } from "./request-effects.js";
import type { ArchitectureGraph, GraphEdge, GraphNode, MethodBinding, MethodGap, HandlerFact, WorkspaceLink } from "./types.js";

export type FlowEvidence = {
  kind: "source" | "inferred";
  rule: string;
  file: string;
  lines: [number, number];
  owner: string;
};

export type StepGuard = {kind:"then" | "else" | "continue" | "loop" | "join" | "try"; line:number; offset?:number};
type CallSite = {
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
  trigger?: {type:"scheduled_job"|"queue"|"message_topic"|"grpc"; schedule?:string; disabled?:boolean; uncertain?:boolean};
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
  project: string;
  snapshot: string;
  workspace?: ArchitectureGraph["workspace"];
  routes: Route[];
  background?: Route[];
  methods: Record<string, { file: string; line: number; code: string; transactions?:TransactionScope[]; actions: Action[] }>;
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
  const outgoing = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    const edges = outgoing.get(edge.from) ?? [];
    edges.push(edge);
    outgoing.set(edge.from, edges);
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
      for (const site of sites) {
        result.push({
          contract, conditionalRegistration:trigger && edge.metadata?.conditional===true || undefined, edgeIds: effect ? [edge.id, effect.id] : [edge.id],
          target: subject.id, label: subject.label, gap,
          binding:edge.metadata?.methodBinding as MethodBinding|undefined,
          kind: effect ? (effect.type === "reads" ? "read" : "write") : kind,
          subscriptions: edge.metadata?.subscriptions as string[] | undefined,
          observations: sites.length===1 && typeof edge.metadata?.runtimeObservations === "number" ? edge.metadata.runtimeObservations : undefined,
          site, remote:remote && sites.length>1 ? {...remote, site:{file:site.file,startLine:site.startLine,endLine:site.endLine}} : remote, rule: String(edge.metadata?.orm ?? edge.metadata?.client ?? edge.type),
          inferred: !!effect || kind === "read" || kind === "write" || edge.source === "heuristic",
          operation: effect ? target.label : typeof edge.metadata?.operation === "string" ? edge.metadata.operation : undefined,
        });
      }
    }
    return result.sort((a, b) => a.site.startLine - b.site.startLine || a.site.offset - b.site.offset);
  }

  for (const node of graph.nodes) {
    const rpc=node.metadata?.grpc as {service:string;rpc:string;line:number}|undefined;
    if (node.type==="method" && rpc && node.sourceLocation) {
      pending.push(node.id);
      const result=node.metadata?.returnType;
      background.push({id:node.id,label:rpc.service+"."+rpc.rpc,trigger:{type:"grpc"},
        project:typeof node.metadata?.projectId==="string" ? node.metadata.projectId : undefined,
        handlers:[{target:node.id,label:node.label,kind:"call",rule:"grpc.handler",edgeIds:[],
          site:{file:node.sourceLocation.file,startLine:rpc.line,endLine:rpc.line,offset:0,context:[],awaited:false},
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
    methods[id] = { transactions:node.metadata?.transactions as TransactionScope[]|undefined, file: node.sourceLocation.file, line: node.sourceLocation.startLine,
      code: typeof node.metadata?.sourcePreview==="string" ? node.metadata.sourcePreview : "", actions: actions(node) };
  }
  return { project: graph.project.name, snapshot: graph.workspace?.revision ?? graph.project.createdAt, workspace: graph.workspace, routes, methods, ...(background.length ? {background} : {}) };
}

function actionKind(edge: GraphEdge, target: GraphNode): Action["kind"] | undefined {
  switch (edge.type) {
    case "handles": case "calls": return target.type === "method" ? "call" : undefined;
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
  const entry = evidence(handler.target, handler.site, route.trigger?.type ?? (/^Query |^Subscription |^Mutation /.test(route.label)
    ? "graphql.resolver" : route.contractSource ? "ts-rest.handler" : "nestjs.route"));
  steps.push({ id: route.trigger?.type==="grpc" ? "grpc:"+route.id : route.id, target: route.id, label: route.label, kind: "entry", order: "source",
    rule: entry.rule, evidence: [entry], edgeIds: [] });
  steps.push({ id: handler.target, target: handler.target, label: handler.label, kind: "handler", order: "source",
    conditionalRegistration:handler.conditionalRegistration, contract:handler.contract, gap:handler.gap, observations: handler.observations, rule: route.trigger ? "consumer" : entry.rule === "graphql.resolver" ? "resolver" : "handles", parent: 0, evidence: [entry], edgeIds: handler.edgeIds });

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
        parent, actionIndex, branch, order, awaited: site.awaited, condition: prerequisite, guards:site.guards, parallelGroup:site.parallelGroup,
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
