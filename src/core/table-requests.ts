import { requestEffects, type RequestEffect } from "./request-effects.js";
import { requestFlow, type RequestIndex } from "./request-flow.js";

// The snapshot is immutable. Only build this lookup if a table is opened.
// Keys are qualified node IDs, including the project for a workspace.
const callersBySnapshot = new WeakMap<RequestIndex, Map<string, Set<string>>>();

const branchCallers = new WeakMap<RequestIndex, Map<string, Set<string>>>();

function callers(index: RequestIndex,includeBranches:boolean) {
  const cache=includeBranches ? branchCallers : callersBySnapshot;
  const cached = cache.get(index);
  if (cached) return cached;
  const reverse = new Map<string, Set<string>>();
  for (const [id, method] of Object.entries(index.methods)) {
    for (const action of method.actions) {
      if (action.kind !== "call" && action.kind !== "read" && action.kind !== "write") continue;
      if (action.gap && action.gap.kind !== "preview") continue;
      if (!includeBranches && action.site.context.some(c=>c==="callback" || c==="catch")) continue;
      const parents = reverse.get(action.target) ?? new Set<string>();
      parents.add(id);
      reverse.set(action.target, parents);
    }
  }
  cache.set(index, reverse);
  return reverse;
}

export interface TableRequest {
  route: RequestIndex["routes"][number];
  step: number;
  kind: "read" | "write";
  file: string;
  line: number;
  operation: string;
  inferred: boolean;
}

// Reverse lookup only narrows the candidates. Use the actual explorer traversal
// to verify each access, its position and evidence even for repeated calls.
export function tableRequests(index: RequestIndex, tableId: string, limit = 320) {
  const reachable=reachableMethods(index,tableId,false);
  const hits: TableRequest[] = [];
  let truncated = 0;
  let ambiguous = 0;
  for (const route of index.routes) {
    if (!route.handlers.some(handler => reachable.has(handler.target))) continue;
    const flow = requestFlow(index, route.id, limit);
    if (flow.status === "ambiguous") ambiguous++;
    if (flow.warnings.includes("limit")) truncated++;
    flow.steps.forEach((step, i) => {
      if (step.target !== tableId || (step.kind !== "read" && step.kind !== "write")) return;
      const source = step.evidence[0];
      hits.push({ route, step: i, kind: step.kind, file: source.file, line: source.lines[0],
        operation: step.operation ?? step.rule, inferred: !!step.inferred });
    });
  }
  return { hits, truncated, ambiguous };
}

function reachableMethods(index:RequestIndex,tableId:string,includeBranches:boolean) {
  const reverse=callers(index,includeBranches);
  const reachable=new Set(reverse.get(tableId));
  for(const id of reachable) for(const caller of reverse.get(id) ?? []) reachable.add(caller);
  return reachable;
}

// Keep conditional paths and background handlers out of direct request counts.
// Validate each possible access against the forward call graph.
export function tableBranches(index:RequestIndex,tableId:string,includeDirect=false) {
  const reachable=reachableMethods(index,tableId,true);
  const paths:{route:RequestIndex["routes"][number];handler:string;label:string;hit:RequestEffect}[]=[];
  for(const route of [...index.routes,...index.background ?? []]) {
    for(const method of route.handlers) {
      if(!reachable.has(method.target) || (method.gap && method.gap.kind!=="preview")) continue;
      if(route.handlers.filter(h=>h.target===method.target).length!==1) continue;
      for(const hit of requestEffects(index,method.target,reachable).effects) {
        if(!includeDirect && !route.trigger && !hit.branch) continue;
        if(hit.action.target!==tableId || !["read","write"].includes(hit.action.kind)) continue;
        paths.push({route,handler:method.target,label:method.label,hit});
      }
    }
  }
  return paths;
}
