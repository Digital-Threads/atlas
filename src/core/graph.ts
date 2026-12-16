import { querySearch } from "./search.js";
import { countByType } from "./inventory.js";
import { explorePath, type NavigationOptions } from "./navigation.js";
import type {
  ArchitectureGraph,
  GraphEdge,
  GraphEdgeType,
  GraphNode,
  GraphSearchResult,
  GraphStats,
  GraphSubgraph,
} from "./types.js";
import { graphEdgeTypes, graphNodeTypes } from "./types.js";
import { ATLAS_VERSION } from "../version.js";
import { edgeKey } from "./edge-key.js";

const validNodeTypes = new Set<string>(graphNodeTypes);
const validEdgeTypes = new Set<string>(graphEdgeTypes);
type EdgeInput = Omit<GraphEdge, "id"> & { id?: string };

export class GraphBuilder {
  readonly nodes = new Map<string, GraphNode>();
  readonly edges = new Map<string, GraphEdge>();
  private readonly waiting = new Map<string, Map<string, EdgeInput>>();

  addNode(node: GraphNode): GraphNode {
    const current = this.nodes.get(node.id);
    if (!current) {
      this.nodes.set(node.id, node);
      const pending = this.waiting.get(node.id);
      if (pending) {
        this.waiting.delete(node.id);
        for (const edge of pending.values()) this.addEdge(edge);
      }
      return node;
    }
    const merged = {
      ...current,
      ...node,
      metadata: { ...current.metadata, ...node.metadata },
    };
    this.nodes.set(node.id, merged);
    return merged;
  }

  addEdge(edge: EdgeInput): GraphEdge | null {
    const key = edgeKey(edge);
    // Wait at the first missing endpoint. Registering it retries this edge
    // and moves it to the second queue only when needed.
    for (const id of [edge.from, edge.to]) {
      if (this.nodes.has(id)) continue;
      const pending = this.waiting.get(id) ?? new Map<string, EdgeInput>();
      pending.set(key, edge);
      this.waiting.set(id, pending);
      return null;
    }
    const id = edge.id ?? `edge:${encodeURIComponent(key)}`;
    const result: GraphEdge = { ...edge, id };
    this.edges.set(key, result);
    return result;
  }

  hasNode(id: string): boolean {
    return this.nodes.has(id);
  }

  validate(): string[] {
    const errors: string[] = [];
    for (const node of this.nodes.values()) {
      if (!validNodeTypes.has(String(node.type))) errors.push(`${node.id}: invalid node type ${String(node.type)}`);
    }
    for (const edge of this.edges.values()) {
      if (!validEdgeTypes.has(String(edge.type))) errors.push(`${edge.id}: invalid edge type ${String(edge.type)}`);
      if (!this.nodes.has(edge.from)) errors.push(`${edge.id}: missing source ${edge.from}`);
      if (!this.nodes.has(edge.to)) errors.push(`${edge.id}: missing target ${edge.to}`);
    }
    return errors;
  }

  toGraph(project: ArchitectureGraph["project"]): ArchitectureGraph {
    const nodes = [...this.nodes.values()].sort((a, b) => a.id.localeCompare(b.id));
    const edges = [...this.edges.values()].sort((a, b) => a.id.localeCompare(b.id));
    const unresolvedEdges = [...this.waiting.values()].flatMap(pending =>
      [...pending.values()].map(({ from, type, to, label }) => ({
        from, type, to, ...(label ? { label } : {}),
        missing: [...new Set([from, to])].filter(id => !this.nodes.has(id)),
      }))).sort((a, b) => edgeKey(a).localeCompare(edgeKey(b)));
    return { formatVersion: 1, version: ATLAS_VERSION, project, nodes, edges, stats: buildStats(nodes, edges),
      ...(unresolvedEdges.length ? { unresolvedEdges } : {}) };
  }
}

function increment<T extends string>(target: Partial<Record<T, number>>, key: T) {
  target[key] = (target[key] ?? 0) + 1;
}

export function buildStats(nodes: GraphNode[], edges: GraphEdge[]): GraphStats {
  const byNodeType = countByType(nodes);
  const byEdgeType: GraphStats["byEdgeType"] = Object.create(null) as GraphStats["byEdgeType"];
  for (const edge of edges) increment(byEdgeType, edge.type);
  return { totalNodes: nodes.length, totalEdges: edges.length, byNodeType, byEdgeType };
}

export class GraphQuery {
  private readonly nodeMap: Map<string, GraphNode>;
  private readonly edgeMap = new Map<string, GraphEdge>();
  private readonly incomingMap = new Map<string, GraphEdge[]>();
  private readonly outgoingMap = new Map<string, GraphEdge[]>();
  private readonly nodesByType = new Map<GraphNode["type"], GraphNode[]>();

  constructor(readonly graph: ArchitectureGraph) {
    this.nodeMap = new Map(graph.nodes.map((node) => [node.id, node]));
    for (const node of graph.nodes) {
      const typed = this.nodesByType.get(node.type) ?? [];
      typed.push(node);
      this.nodesByType.set(node.type, typed);
    }
    for (const edge of graph.edges) {
      this.edgeMap.set(edge.id, edge);
      const incoming = this.incomingMap.get(edge.to) ?? [];
      incoming.push(edge);
      this.incomingMap.set(edge.to, incoming);
      const outgoing = this.outgoingMap.get(edge.from) ?? [];
      outgoing.push(edge);
      this.outgoingMap.set(edge.from, outgoing);
    }
  }

  findNode(query: string): GraphNode[] {
    return this.search(query).map(hit=>hit.node);
  }

  search(query: string): GraphSearchResult[] {
    return querySearch(this.graph,query).results;
  }

  getNode(id: string): GraphNode | null {
    return this.nodeMap.get(id) ?? null;
  }

  getIncoming(id: string): GraphEdge[] {
    return this.incomingMap.get(id) ?? [];
  }

  getOutgoing(id: string): GraphEdge[] {
    return this.outgoingMap.get(id) ?? [];
  }

  findRoutes(): GraphNode[] { return this.byType("route"); }
  findServices(): GraphNode[] { return this.byType("service"); }
  findControllers(): GraphNode[] { return this.byType("controller"); }
  findTables(): GraphNode[] { return this.byType("table"); }
  findSchemas(): GraphNode[] { return this.byType("schema"); }
  findIndexes(): GraphNode[] { return this.byType("index"); }
  findConstraints(): GraphNode[] { return this.byType("constraint"); }
  findMigrations(): GraphNode[] { return this.byType("migration"); }
  findScheduledJobs(): GraphNode[] { return this.byType("scheduled_job"); }
  findWorkflows(): GraphNode[] { return this.byType("workflow"); }
  findDeployments(): GraphNode[] { return this.byType("deployment"); }
  findEnvironments(): GraphNode[] { return this.byType("environment"); }
  findExternalApis(): GraphNode[] { return this.byType("external_api"); }
  findMessageTopics(): GraphNode[] { return this.byType("message_topic"); }
  findQueues(): GraphNode[] { return this.byType("queue"); }
  findProcessors(): GraphNode[] { return this.byType("processor"); }

  findTableProfile(tableId: string): GraphSubgraph {
    const table = this.nodeMap.get(tableId);
    if (!table || table.type !== "table") return { nodes: [], edges: [] };
    const edgeTypes = new Set<GraphEdgeType>(["has_column", "indexes", "contains", "references", "reads", "writes", "creates", "alters", "drops"]);
    const edges = [...this.getIncoming(tableId), ...this.getOutgoing(tableId)]
      .filter((edge) => edgeTypes.has(edge.type));
    const ids = new Set([tableId, ...edges.flatMap((edge) => [edge.from, edge.to])]);
    return { nodes: [...ids].map((id) => this.nodeMap.get(id)).filter(Boolean) as GraphNode[], edges };
  }

  getNeighbors(nodeId: string, depth = 1): GraphSubgraph {
    if (!this.nodeMap.has(nodeId)) return { nodes: [], edges: [] };
    const nodeIds = new Set([nodeId]);
    const edgeIds = new Set<string>();
    let frontier = [nodeId];
    for (let level = 0; level < Math.max(0, depth) && frontier.length; level += 1) {
      const next: string[] = [];
      for (const id of frontier) {
        for (const edge of [...this.getIncoming(id), ...this.getOutgoing(id)]) {
          edgeIds.add(edge.id);
          const neighbor = edge.from === id ? edge.to : edge.from;
          if (!nodeIds.has(neighbor)) { nodeIds.add(neighbor); next.push(neighbor); }
        }
      }
      frontier = next;
    }
    return {
      nodes: [...nodeIds].map((id) => this.nodeMap.get(id)).filter(Boolean) as GraphNode[],
      edges: [...edgeIds].map((id) => this.edgeMap.get(id)).filter(Boolean) as GraphEdge[],
    };
  }

  findFlowFromRoute(routeId: string): GraphSubgraph {
    return this.walk(routeId, "outgoing", 12, new Set([
      "handles", "calls", "reads", "writes", "uses", "connects_to", "validates", "returns",
      "publishes_to", "delivers_to", "enqueues", "processes",
    ]));
  }

  findAsyncRoots(): GraphNode[] {
    return this.graph.nodes.filter(node => ["message_topic", "queue", "scheduled_job"].includes(node.type) || node.metadata?.cqrsType);
  }

  findAsyncFlow(rootId: string, job?: string): GraphSubgraph {
    const root = this.nodeMap.get(rootId);
    if (!root || (!["message_topic", "queue", "scheduled_job"].includes(root.type) && !root.metadata?.cqrsType)) return { nodes: [], edges: [] };
    const task = job ?? (typeof root.metadata?.job === "string" ? root.metadata.job : undefined);
    const matches = (edge: GraphEdge) => !task || !["enqueues", "delivers_to", "schedules"].includes(edge.type) ||
      edge.metadata?.job === task || edge.metadata?.job === "any";
    const flow = this.walk(rootId, "outgoing", 12, new Set([
      "delivers_to", "calls", "reads", "writes", "uses", "connects_to", "publishes_to", "enqueues", "processes",
      "schedules", "triggers",
    ]), matches);
    const nodeIds = new Set(flow.nodes.map((node) => node.id));
    const edgeIds = new Set(flow.edges.map((edge) => edge.id));
    for (const edge of this.getIncoming(rootId).filter((item) => ["publishes_to", "enqueues", "triggers", "schedules"].includes(item.type) && matches(item))) {
      nodeIds.add(edge.from);
      edgeIds.add(edge.id);
    }
    return {
      nodes: [...nodeIds].map((id) => this.nodeMap.get(id)).filter(Boolean) as GraphNode[],
      edges: [...edgeIds].map((id) => this.edgeMap.get(id)).filter(Boolean) as GraphEdge[],
    };
  }

  findDependencies(nodeId: string, depth = 2): GraphSubgraph {
    return this.walk(nodeId, "outgoing", depth);
  }

  findDependents(nodeId: string, depth = 2): GraphSubgraph {
    return this.walk(nodeId, "incoming", depth);
  }

  findPath(
    fromId: string,
    toId: string,
    direction: "outgoing" | "both" = "outgoing",
    maxDepth = 20,
  ): GraphSubgraph {
    const {nodes,edges}=this.explainPath(fromId,toId,{direction,maxDepth});
    return {nodes,edges};
  }

  explainPath(fromId:string,toId:string,options:NavigationOptions={}) {
    return explorePath({nodes:this.nodeMap,outgoing:this.outgoingMap,incoming:this.incomingMap},fromId,toId,options);
  }

  private byType(type: GraphNode["type"]): GraphNode[] {
    return this.nodesByType.get(type) ?? [];
  }

  private walk(
    startId: string,
    direction: "incoming" | "outgoing",
    depth: number,
    allowedTypes?: Set<GraphEdgeType>,
    accept?: (edge: GraphEdge) => boolean,
  ): GraphSubgraph {
    if (!this.nodeMap.has(startId)) return { nodes: [], edges: [] };
    const nodeIds = new Set([startId]);
    const edgeIds = new Set<string>();
    let frontier = [startId];
    for (let level = 0; level < Math.max(0, depth) && frontier.length; level += 1) {
      const next: string[] = [];
      for (const id of frontier) {
        const edges = direction === "outgoing" ? this.getOutgoing(id) : this.getIncoming(id);
        for (const edge of edges) {
          if (allowedTypes && !allowedTypes.has(edge.type)) continue;
          if (accept && !accept(edge)) continue;
          edgeIds.add(edge.id);
          const neighbor = direction === "outgoing" ? edge.to : edge.from;
          if (!nodeIds.has(neighbor)) {
            nodeIds.add(neighbor);
            next.push(neighbor);
          }
        }
      }
      frontier = next;
    }
    return {
      nodes: [...nodeIds].map((id) => this.nodeMap.get(id)).filter(Boolean) as GraphNode[],
      edges: [...edgeIds].map((id) => this.edgeMap.get(id)).filter(Boolean) as GraphEdge[],
    };
  }
}
