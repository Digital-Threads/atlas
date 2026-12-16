import { runtimePaths } from "./paths.js";
import { readFile } from "node:fs/promises";
import { buildStats } from "../core/graph.js";
import { edgeKey } from "../core/edge-key.js";
import { z } from "zod";
import { graphEdgeTypes, graphNodeTypes, type ArchitectureGraph, type GraphEdge, type GraphNode, type RuntimeTraceEvent, type RuntimeTraceNode, type WorkspaceLink, type WorkspaceSnapshot } from "../core/types.js";

const validNodeTypes = new Set<string>(graphNodeTypes);

const identifier = z.string().min(1).refine(value => value.trim().length > 0);
const descriptor = z.object({
  id: identifier, type: z.enum(graphNodeTypes), label: z.string().optional(), file: z.string().optional(),
});
const runtimeEvent = z.strictObject({
  span:z.strictObject({snapshot:identifier,traceId:identifier,id:identifier,parentId:identifier.optional()}).optional(),
  from: identifier, to: identifier, type: z.enum(graphEdgeTypes), label: z.string().optional(),
  schemaVersion: z.literal(1).optional(), workspaceRevision: z.string().regex(/^[0-9a-f]{64}$/).optional(),
  count: z.number().int().positive().optional(), durationMs: z.number().nonnegative().optional(),
  timestamp: z.string().refine(value => Number.isFinite(Date.parse(value))).optional(),
  fromNode: descriptor.optional(), toNode: descriptor.optional(), metadata: z.record(z.string(), z.unknown()).optional(),
}).refine(event=>!event.span || (event.count ?? 1)===1).refine(event => (!event.fromNode || event.fromNode.id === event.from) && (!event.toNode || event.toNode.id === event.to));

export async function readRuntimeEvents(path: string): Promise<RuntimeTraceEvent[]> {
  const content = await readFile(path, "utf8");
  if (!content.trim()) return [];
  const events = new Map<string, RuntimeTraceEvent>();
  for (const [index, line] of content.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    let raw: unknown;
    try { raw = JSON.parse(line); }
    catch { throw new Error("Invalid runtime trace JSON on line " + (index + 1)); }
    const parsed = runtimeEvent.safeParse(raw);
    if (!parsed.success) throw new Error("Invalid runtime trace event on line " + (index + 1));
    const event = parsed.data;
    const key = event.span ? "span:"+index : JSON.stringify([event.workspaceRevision, edgeKey(event)]);
    const current = events.get(key);
    const timestamp = current?.timestamp && (!event.timestamp || Date.parse(current.timestamp) > Date.parse(event.timestamp))
      ? current.timestamp : event.timestamp;
    events.set(key, {
      ...current, ...event, timestamp,
      count: (current?.count ?? 0) + (event.count ?? 1),
      durationMs: (current?.durationMs ?? 0) + (event.durationMs ?? 0),
      metadata: { ...current?.metadata, ...event.metadata },
    });
  }
  return [...events.values()];
}

export function mergeRuntimeEvidence(graph: ArchitectureGraph, events: RuntimeTraceEvent[]): ArchitectureGraph {
  const nodes = new Map(graph.nodes.map((node) => [node.id, { ...node, metadata: { ...node.metadata } }]));
  const edges = new Map<string, GraphEdge>();
  const unique = new Map<string, string | null>();
  const unmatched:NonNullable<WorkspaceSnapshot["unmatchedRuntime"]>=[];
  const paths=runtimePaths(graph);
  const counts=new Map<string,number>();
  const observed=new Map<string,WorkspaceLink>();
  for (const edge of graph.edges) {
    const key = edgeKey(edge);
    const endpoints = edgeKey({ from: edge.from, type: edge.type, to: edge.to });
    edges.set(key, { ...edge, metadata: { ...edge.metadata } });
    if (edge.source !== "runtime") unique.set(endpoints, unique.has(endpoints) ? null : key);
  }
  for (const event of events) {
    if (!runtimeEvent.safeParse(event).success) throw new Error("Invalid runtime trace event");
    if (event.workspaceRevision !== graph.workspace?.revision) throw new Error("Runtime workspace revision does not match this snapshot");
    if (graph.workspace && (!nodes.has(event.from) || !nodes.has(event.to))) {
      throw new Error("Workspace observations require exact node IDs from the selected snapshot");
    }
    const from = resolveNodeId(nodes, event.from, event.fromNode);
    const to = resolveNodeId(nodes, event.to, event.toNode);
    const requested = edgeKey({ from, type: event.type, to, label: event.label });
    const match = event.label ? undefined : unique.get(requested);
    const label = match === null ? "runtime:unattributed" : event.label;
    const key = match === null ? edgeKey({ from, type: event.type, to, label }) : match ?? requested;
    const current = edges.get(key);
    paths.record(event,current);
    const amount = Math.max(1, event.count ?? 1);
    const prior=counts.get(key) ?? 0;
    const observations=prior+amount;
    counts.set(key,observations);
    // Preserve cross-project measurements without creating a second, unbound static path.
    if (graph.workspace && !current && nodes.get(from)?.metadata?.projectId!==nodes.get(to)?.metadata?.projectId) {
      unmatched.push({from,to,type:event.type,count:amount});
      continue;
    }
    const configured = current?.metadata?.workspaceLink as WorkspaceLink | undefined;
    const previous=prior ? current?.metadata : undefined;
    const previousTime=previous?.lastObservedAt;
    const timestamp=event.timestamp ?? new Date().toISOString();
    const runtimeMetadata = {
      ...current?.metadata,
      runtimeMetadata: event.metadata,
      ...(match === null ? { ambiguousRelation: true } : {}),
      runtimeObserved: true,
      runtimeObservations: observations,
      lastObservedAt: typeof previousTime==="string" && Date.parse(previousTime)>Date.parse(timestamp) ? previousTime : timestamp,
      ...(event.durationMs !== undefined ? { runtimeDurationMs: Number(previous?.runtimeDurationMs ?? 0)+event.durationMs } : {}),
      evidenceSources: [...new Set([...(Array.isArray(current?.metadata?.evidenceSources) ? current.metadata.evidenceSources as string[] : []), current?.source, "runtime"].filter(Boolean))],
    };
    if (configured?.status==="linked" && event.type==="calls" && configured.caller===from && configured.handler===to) {
      const link={...configured,observations};
      observed.set(link.id,link);
      Object.assign(runtimeMetadata,{workspaceLink:link});
    }
    edges.set(key, current ? {
      ...current,
      metadata: runtimeMetadata,
    } : {
      id: `edge:${encodeURIComponent(key)}`,
      from,
      to,
      type: event.type,
      ...(label ? { label } : {}),
      source: "runtime",
      confidence: 1,
      metadata: runtimeMetadata,
    });
  }
  const nextNodes = [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id));
  const nextEdges = [...edges.values()].sort((a, b) => a.id.localeCompare(b.id));
  const workspace = graph.workspace && { ...graph.workspace,
    links:graph.workspace.links.map(l=>observed.get(l.id) ?? l),
    issues:[...graph.workspace.issues.filter(issue=>!issue.startsWith("unmatched_runtime ")),
      ...(unmatched.length?["unmatched_runtime "+unmatched.length]:[])],
    unmatchedRuntime:unmatched.length?unmatched:undefined,
  };
  return { ...graph, runtimePaths:paths.finish(), ...(workspace ? {workspace}:{}), nodes: nextNodes, edges: nextEdges, stats: buildStats(nextNodes, nextEdges) };
}

function resolveNodeId(nodes: Map<string, GraphNode>, requestedId: string, descriptor?: RuntimeTraceNode): string {
  if (nodes.has(requestedId)) return requestedId;
  const method = requestedId.match(/^method:([^.@]+)\.([^@]+)$/);
  if (method) {
    const matches = [...nodes.values()].filter((node) => node.type === "method" && node.metadata?.class === method[1] && node.metadata?.method === method[2]);
    if (matches.length === 1) return matches[0].id;
    if (matches.length > 1) throw new Error("Ambiguous runtime method. Use an exact node ID.");
  }
  if (!nodes.has(requestedId)) {
    const prefix = requestedId.split(":", 1)[0];
    const type = descriptor?.type ?? (validNodeTypes.has(prefix) ? prefix as GraphNode["type"] : "provider");
    nodes.set(requestedId, {
      id: requestedId,
      type,
      label: descriptor?.label ?? requestedId,
      name: descriptor?.label ?? requestedId,
      file: descriptor?.file,
      source: "runtime",
      confidence: 1,
      metadata: { runtimeObserved: true },
    });
  }
  return requestedId;
}
