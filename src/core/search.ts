import { inScope, nodeScope, queryOptions, type InventoryOptions } from "./inventory.js";
import type { ArchitectureGraph, GraphNode } from "./types.js";

type Fields = Pick<GraphNode,"id"|"type"|"label"|"file"|"name"> & {
  project?: string;
  app?: string;
  appId?: string;
};

export function searchFields(node: GraphNode): Fields {
  const app = node.metadata?.app as { name?: string } | undefined;
  const { id, type, label, name, file } = node;
  return { id, type, label, name, file, ...nodeScope(node), app: app?.name };
}

const keys = ["label","id","name","file","type","project","app","appId"] as const;

// Rank the full set before slicing. The offline viewer uses these same fields
// without serializing arbitrary metadata (including source previews) into its index.
export function rankNodes<T>(nodes: Iterable<T>, value: string, fields: (node:T)=>Fields,
  options: InventoryOptions = {}, extra?: (node:T)=>string) {
  const needle = value.trim().toLowerCase();
  const hits: {node:T; score:number; matches:string[]; exactId:boolean}[] = [];
  if (!needle) return hits;
  for (const node of nodes) {
    const item = fields(node);
    if ((options.type && options.type !== item.type) || !inScope(item, options)) continue;
    const matches: string[] = keys.filter(key => item[key]?.toLowerCase().includes(needle));
    if (extra?.(node).toLowerCase().includes(needle)) matches.push("metadata");
    if (!matches.length) continue;
    const label = item.label.toLowerCase();
    const score = label === needle ? 100 :
      item.type === "route" && label.endsWith(" " + needle) ? 90 :
      item.type === "module" && label === needle+"module" ? 85 :
      label.startsWith(needle) ? 80 : matches.includes("label") ? 70 : matches.includes("id") ? 60 : 20;
    hits.push({node, score, matches, exactId:item.id === value.trim()});
  }
  return hits.sort((a,b) => Number(b.exactId) - Number(a.exactId) || b.score - a.score);
}

export function querySearch(graph: ArchitectureGraph, value: string, options: InventoryOptions & {includeMetadata?:boolean} = {}) {
  const { project, appId, type, offset, limit } = queryOptions(options);
  const hits = rankNodes(graph.nodes, value, searchFields, options,
    options.includeMetadata ? node => JSON.stringify(node.metadata ?? {}) : undefined);
  const results = hits.slice(offset,offset+limit).map(({node,score,matches})=>({node,score,matches}));
  return { revision: graph.workspace?.revision ?? graph.project.createdAt, scope:{project,appId}, type,
    total:hits.length, offset, limit, nextOffset: offset+limit < hits.length ? offset+limit : null, results };
}

// Resolve identities separately from discovery. A file or project name alone
// cannot identify a table or a queue, even if it happens to contain only one.
export function resolveSubject(nodes: GraphNode[], text: string, project?: string) {
  const value = text.trim();
  const scoped = project ? nodes.filter(node => nodeScope(node).project === project) : nodes;
  const byId = scoped.find(node => node.id === value);
  const exact = scoped.filter(node => node.metadata?.localId === value || node.label === value || node.name === value);
  const matches = byId ? [byId] : exact.length ? exact :
    rankNodes(scoped,value,searchFields).filter(hit => hit.matches.some(k=>["label","id","name"].includes(k))).map(hit=>hit.node);
  return {
    node: matches.length === 1 ? matches[0] : null,
    candidates: matches.length > 1 ? matches.map(node => ({id:node.id, label:node.label, ...nodeScope(node)})) : [],
  };
}
