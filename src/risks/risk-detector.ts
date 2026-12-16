import type { ArchitectureGraph, ArchitectureRisk, GraphEdge, GraphNode } from "../core/types.js";

export function detectRisks(graph: ArchitectureGraph): ArchitectureRisk[] {
  const risks: ArchitectureRisk[] = [];
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const outgoing = groupEdges(graph.edges, "from");
  const incoming = groupEdges(graph.edges, "to");
  const owners = new Map(graph.edges.filter(e => e.type === "has_method").map(e => [e.to, e.from]));

  function reachesService(handler: string) {
    const owner = owners.get(handler);
    const pending = new Set([handler]);
    for (const method of pending) {
      for (const edge of outgoing.get(method) ?? []) {
        if (edge.type !== "calls") continue;
        const target = nodes.get(edge.to);
        const targetOwner = owners.get(edge.to);
        const dependency=targetOwner ? nodes.get(targetOwner) : target;
        if (dependency && dependency.source!=="heuristic" &&
            (["service","use_case"].includes(dependency.type) ||
             (dependency.type==="provider" && dependency.metadata?.providerStrategy==="useFactory" &&
              target?.file?.includes("/application/") && target.source==="ast"))) return true;
        if (owner && owner === targetOwner) pending.add(edge.to);
      }
    }
    return false;
  }

  function databaseAccess(edge: GraphEdge) {
    if (edge.type === "reads" || edge.type === "writes") return true;
    if (edge.type !== "calls" || !nodes.get(edge.to)?.metadata?.databaseOperation) return false;
    return outgoing.get(edge.to)?.some(op =>
      (op.type === "reads" || op.type === "writes") && op.metadata?.orm === edge.metadata?.orm);
  }

  for (const service of graph.nodes.filter((node) => node.type === "service" && node.source !== "heuristic")) {
    const edges = outgoing.get(service.id) ?? [];
    const parameters = Array.isArray(service.metadata?.injectedParameters) ? service.metadata.injectedParameters
      : [...new Set(edges.filter(e => e.type === "injects").map(e => e.metadata?.parameter ?? e.to))];
    if (parameters.length > 5) {
      risks.push({ ...risk("too-many-dependencies", "high", `${service.label} has ${parameters.length} injected dependencies`, "The service has a large dependency surface and may own too many responsibilities.", "Split the service by cohesive business capability.", service),
        metadata: { parameters } });
    }
    const tested = (incoming.get(service.id) ?? []).some((edge) => edge.type === "tests");
    if (!tested) {
      risks.push(risk("missing-service-test", "medium", `${service.label} has no detected test`, "No *.spec.ts or *.test.ts import was linked to this service.", "Add focused unit tests for the service's public behavior.", service));
    }
    const apiCount = new Set(walkTargets(service.id, outgoing, new Set(["has_method", "connects_to"]), 2)
      .filter((id) => nodes.get(id)?.type === "external_api" && !nodes.get(id)?.metadata?.httpBoundary)).size;
    if (apiCount > 3) {
      risks.push(risk("too-many-external-apis", "high", `${service.label} connects to ${apiCount} external APIs`, "The service coordinates many remote systems and has a wide failure surface.", "Move integrations behind dedicated adapters and define timeout/fallback policies.", service, apiCount));
    }
  }

  for (const controller of graph.nodes.filter((node) => node.type === "controller")) {
    const methods = (outgoing.get(controller.id) ?? []).filter((edge) => edge.type === "has_method");
    if (methods.length > 10) {
      risks.push(risk("large-controller", "medium", `${controller.label} exposes ${methods.length} methods`, "The controller may be handling too many responsibilities.", "Split routes into smaller controllers grouped by resource or use case.", controller, methods.length));
    }
    const directDatabase = methods.flatMap(edge => outgoing.get(edge.to) ?? []).find(databaseAccess);
    if (directDatabase) {
      const sites = directDatabase.metadata?.callSites;
      const evidence = Array.isArray(sites) ? sites[0] : directDatabase.metadata?.evidence;
      risks.push({ ...risk("controller-database-access", "high", `${controller.label} directly accesses the database`, "A controller method contains a database operation.", "Move database access into a service or repository layer.", controller),
        metadata: { edgeId: directDatabase.id, evidence } });
    }
  }

  for (const route of graph.nodes.filter((node) => node.type === "route")) {
    const handlers = (outgoing.get(route.id) ?? []).filter(edge => edge.type === "handles");
    if (handlers.length === 1 && !reachesService(handlers[0].to)) {
      risks.push(risk("route-without-service", "low", `${route.label} has no detected service call`, "The route handler does not call a known service method.", "Confirm that business logic is delegated to a service layer.", route));
    }
  }

  for (const container of graph.nodes.filter((node) => node.type === "container" && node.framework === "kubernetes")) {
    if (!container.metadata?.resources) {
      risks.push(risk("missing-container-resources", "medium", `${container.label} has no detected resource policy`, "The Kubernetes container has no detected CPU or memory requests/limits.", "Define resource requests and limits for predictable scheduling and capacity planning.", container));
    }
    const job = incoming.get(container.id)?.some(e => e.type === "contains" && nodes.get(e.from)?.metadata?.kind === "Job");
    if (!job && !container.metadata?.initContainer && (!container.metadata?.readinessProbe || !container.metadata?.livenessProbe)) {
      risks.push(risk("missing-container-probes", "high", `${container.label} has incomplete health probes`, "The Kubernetes container is missing a readiness or liveness probe.", "Add both probes so traffic and restarts follow application health.", container));
    }
  }

  for (const image of graph.nodes.filter((node) => node.type === "container_image" && !node.metadata?.baseImage && !node.metadata?.localBuild)) {
    if (!image.label.includes(":") || /:latest$/i.test(image.label)) {
      risks.push(risk("mutable-container-image", "high", `${image.label} uses a mutable image reference`, "The deployment cannot be reliably reproduced from an unpinned container tag.", "Publish and deploy an immutable version or digest.", image));
    }
  }

  for (const migration of graph.nodes.filter((node) => node.type === "migration")) {
    const destructive = (outgoing.get(migration.id) ?? []).filter((edge) => edge.type === "drops");
    if (destructive.length) {
      risks.push(risk("destructive-migration", "high", `${migration.label} contains destructive changes`, `The migration drops ${destructive.length} detected database structure(s).`, "Review rollback, backup, and zero-downtime compatibility before deployment.", migration, destructive.length));
    }
  }

  for (const deployment of graph.nodes.filter((node) => node.type === "deployment" && node.metadata?.environment === "production" && node.framework === "kubernetes")) {
    if (typeof deployment.metadata?.replicas === "number" && deployment.metadata.replicas < 2) {
      risks.push(risk("single-production-replica", "high", `${deployment.label} has ${deployment.metadata.replicas} production replica${deployment.metadata.replicas === 1 ? "" : "s"}`, "Fewer than two replicas can create an availability gap during failure or rollout.", "Run at least two replicas when the workload and budget allow it.", deployment, deployment.metadata.replicas));
    }
  }

  for (const cycle of findImportCycles(graph)) {
    const first = nodes.get(cycle[0]);
    risks.push({
      id: `risk:circular-import:${risks.length + 1}`,
      type: "circular-import",
      severity: "high",
      title: "Circular file imports detected",
      description: cycle.join(" -> "),
      recommendation: "Break the cycle by extracting a shared contract or reversing one dependency.",
      nodeId: first?.id,
      file: first?.file,
      metadata: { cycle },
    });
  }

  return risks;
}

function risk(type: string, severity: ArchitectureRisk["severity"], title: string, description: string, recommendation: string, node: GraphNode, count?: number): ArchitectureRisk {
  return { id: `risk:${type}:${node.id}`, type, severity, title, description, recommendation, nodeId: node.id, file: node.file,
    ...(count === undefined ? {} : { metadata: { count } }) };
}

function groupEdges(edges: GraphEdge[], key: "from" | "to"): Map<string, GraphEdge[]> {
  const result = new Map<string, GraphEdge[]>();
  for (const edge of edges) result.set(edge[key], [...(result.get(edge[key]) ?? []), edge]);
  return result;
}

function walkTargets(start: string, outgoing: Map<string, GraphEdge[]>, allowed: Set<GraphEdge["type"]>, depth: number): string[] {
  const result = new Set<string>();
  let frontier = [start];
  for (let level = 0; level < depth; level += 1) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const edge of outgoing.get(id) ?? []) {
        if (!allowed.has(edge.type)) continue;
        if (!result.has(edge.to)) { result.add(edge.to); next.push(edge.to); }
      }
    }
    frontier = next;
  }
  return [...result];
}

function findImportCycles(graph: ArchitectureGraph): string[][] {
  const adjacency = new Map<string, string[]>();
  for (const edge of graph.edges.filter((item) => item.type === "imports" && item.from.startsWith("file:") && item.to.startsWith("file:"))) {
    adjacency.set(edge.from, [...(adjacency.get(edge.from) ?? []), edge.to]);
  }
  const cycles = new Map<string, string[]>();
  const visited = new Set<string>();
  const active = new Set<string>();
  const stack: string[] = [];
  const visit = (id: string) => {
    if (active.has(id)) {
      const start = stack.indexOf(id);
      const cycle = [...stack.slice(start), id];
      const key = [...new Set(cycle)].sort().join("|");
      cycles.set(key, cycle);
      return;
    }
    if (visited.has(id)) return;
    visited.add(id); active.add(id); stack.push(id);
    for (const target of adjacency.get(id) ?? []) visit(target);
    stack.pop(); active.delete(id);
  };
  for (const id of adjacency.keys()) visit(id);
  return [...cycles.values()].slice(0, 50);
}
