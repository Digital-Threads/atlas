import { graphNodeTypes, type ArchitectureGraph, type GraphNode, type GraphNodeType, type GraphStats } from "./types.js";

type Scope = { project?: string; appId?: string };
type Entry = Scope & { type: GraphNodeType };

// Project IDs belong to workspace members. Only HTTP and GraphQL entries have application ownership.
export function nodeScope(node: GraphNode): Scope {
  const project = node.metadata?.projectId;
  const app = node.metadata?.app as { id?: unknown } | undefined;
  return { project: typeof project === "string" ? project : undefined,
    appId: (node.type === "route" || node.type === "graphql_operation") && typeof app?.id === "string" ? app.id : undefined };
}

export function inScope(node: Entry, scope: Scope) {
  return (!scope.project || node.project === scope.project) &&
    (!scope.appId || (node.type !== "route" && node.type !== "graphql_operation") || (node.appId ?? "?") === scope.appId);
}

export function countByType(nodes: Iterable<Pick<Entry,"type">>) {
  const counts: GraphStats["byNodeType"] = Object.create(null);
  for (const { type } of nodes) counts[type] = (counts[type] ?? 0) + 1;
  return counts;
}

export interface InventoryOptions extends Scope {
  type?: GraphNodeType;
  limit?: number;
  offset?: number;
}

export function queryOptions(options: InventoryOptions) {
  const { project, appId, type, offset = 0, limit = 100 } = options;
  if (project !== undefined && !project.trim()) throw new Error("Expected a project ID.");
  if (appId !== undefined && !appId.trim()) throw new Error("Expected an application ID.");
  if (type !== undefined && !graphNodeTypes.includes(type)) throw new Error("Unknown node type. Use a type from graph.json.");
  if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("Expected a non-negative offset.");
  if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error("Expected a limit between 1 and 1000.");
  return { project, appId, type, offset, limit };
}

export function queryInventory(graph: ArchitectureGraph, options: InventoryOptions = {}) {
  const { project, appId, type, offset, limit } = queryOptions(options);
  if (!type && (options.limit !== undefined || options.offset !== undefined)) throw new Error("Choose a node type for pagination.");
  const nodes = project || appId ? graph.nodes.filter(node => inScope({type:node.type, ...nodeScope(node)}, options)) : graph.nodes;
  const counts = countByType(nodes);
  for (const kind of graphNodeTypes) counts[kind] ??= 0;
  const base = { revision: graph.workspace?.revision ?? graph.project.createdAt,
    scope: { project, appId }, total: nodes.length, counts };
  if (!type) return base;
  const ids: string[] = [];
  let position = 0;
  for (const node of nodes) {
    if (node.type !== type) continue;
    if (position++ < offset) continue;
    ids.push(node.id);
    if (ids.length === limit) break;
  }
  return { ...base, type, ids, offset, limit, nextOffset: offset + ids.length < (counts[type] ?? 0) ? offset + ids.length : null };
}
