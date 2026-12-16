import { querySearch, resolveSubject } from "../core/search.js";
import { relationCategories } from "../core/navigation.js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import * as z from "zod/v4";
import { GraphQuery } from "../core/graph.js";
import { buildCatalog, getImpact, indexCatalog, type CatalogIndex } from "../core/impact.js";
import { buildRequestIndex, matchRequestRoutes, requestFlow, type RequestIndex } from "../core/request-flow.js";
import { queryInventory } from "../core/inventory.js";
import { graphNodeTypes, type ArchitectureGraph } from "../core/types.js";

export async function startMcpServer(projectPath: string, outputPath = ".atlas"): Promise<void> {
  const graphPath = resolve(projectPath, outputPath, "graph.json");
  const graph = JSON.parse(await readFile(graphPath, "utf8")) as ArchitectureGraph;
  const query = new GraphQuery(graph);
  let requests: RequestIndex | undefined;
  let catalog: CatalogIndex | undefined;
  const server = new McpServer({ name: "atlas", version: graph.version });
  const revision = graph.workspace?.revision ?? graph.project.createdAt;
  const result = (payload: Record<string, unknown>) => {
    const data = { revision, ...payload };
    return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }], structuredContent: data };
  };

  server.registerTool("atlas_get_impact", {
    description: "Trace affected consumers, alternative paths and related tests for an exact node ID.",
    inputSchema: { id: z.string().min(1), project: z.string().optional(),
      allEntries:z.boolean().optional().describe("One proof per reachable entry and impact kind. Ignores depth and limit."),
      depth: z.number().int().min(1).max(32).optional(), limit: z.number().int().min(1).max(1000).optional() },
  }, async ({ id, ...options }) => {
    catalog ??= indexCatalog(buildCatalog(graph));
    return result({ ...getImpact(catalog, id, options) });
  });

  const filters = {
    type: z.enum(graphNodeTypes).optional(), project: z.string().min(1).optional(), appId: z.string().min(1).optional(),
    offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(1000).optional(),
  };
  const searchInput = { ...filters, query:z.string().trim().min(1), includeMetadata:z.boolean().optional() };
  server.registerTool("atlas_find_node", {
    description: "Find nodes by name, ID, type, file, route or application. Set includeMetadata to search raw metadata too.",
    inputSchema: searchInput,
  }, async ({ query: value, ...options }) => {
    const page = querySearch(graph,value,options);
    return result({ ...page, results:page.results.map(hit=>hit.node) });
  });

  server.registerTool("atlas_get_node", {
    description: "Get one node and its incoming, outgoing, and method relationships.",
    inputSchema: { id: z.string().min(1) },
  }, async ({ id }) => {
    const node = query.getNode(id);
    const outgoing = query.getOutgoing(id);
    const methods = outgoing.filter((edge) => edge.type === "has_method").map((edge) => query.getNode(edge.to)).filter(Boolean);
    return result({ node, incoming: query.getIncoming(id), outgoing, methods });
  });

  server.registerTool("atlas_get_dependencies", {
    description: "Traverse outgoing architecture dependencies from a node.",
    inputSchema: { id: z.string().min(1), depth: z.number().int().min(1).max(10).default(2) },
  }, async ({ id, depth }) => result({ graph: query.findDependencies(id, depth) }));

  server.registerTool("atlas_get_dependents", {
    description: "Traverse incoming architecture dependents of a node.",
    inputSchema: { id: z.string().min(1), depth: z.number().int().min(1).max(10).default(2) },
  }, async ({ id, depth }) => result({ graph: query.findDependents(id, depth) }));

  server.registerTool("atlas_find_path", {
    description: "Find the shortest explainable architecture path between two exact node IDs.",
    inputSchema: {
      from: z.string().min(1),
      to: z.string().min(1),
      direction: z.enum(["outgoing", "incoming", "both"]).default("outgoing"),
      categories: z.array(z.enum(relationCategories)).optional(),
      maxDepth: z.number().int().min(0).max(50).nullable().default(20),
    },
  }, async ({ from, to, ...options }) => {
    const {nodes,edges,status,reversed}=query.explainPath(from,to,options);
    return result({from: query.getNode(from), to: query.getNode(to), path:{nodes,edges},status,reversed});
  });

  server.registerTool("atlas_find_routes", { description: "List all detected HTTP routes." }, async () => result({ routes: query.findRoutes() }));

  server.registerTool("atlas_find_flow", {
    description: "Return a route graph and static request path. For ambiguous addresses retry with a candidate's id or appId.",
    inputSchema: { query: z.string().trim().min(1), appId: filters.appId, project: filters.project },
  }, async ({ query: value, appId, project }) => {
    requests ??= buildRequestIndex(graph);
    const { exact, related } = matchRequestRoutes(requests, value, appId, project);
    const matches = exact.length ? exact : related;
    if (matches.length > 1) return result({
      route: null, flow: { nodes: [], edges: [] },
      request: { status: "ambiguous", steps: [], warnings: ["multiple_routes"] },
      candidates: matches.map(({ id, label, project, app, constraints }) => ({ id, label, project, appId: app?.id, application: app?.name, file: app?.file, constraints })),
    });
    const route = matches.length ? query.getNode(matches[0].id) : null;
    return result({
      route: route ?? null,
      flow: route ? query.findFlowFromRoute(route.id) : { nodes: [], edges: [] },
      request: requestFlow(requests, route?.id ?? ""),
    });
  });

  server.registerTool("atlas_find_tables", { description: "List detected database tables." }, async () => result({ tables: query.findTables() }));
  server.registerTool("atlas_find_data_model", { description: "List schemas, tables, indexes, constraints, migrations, and ClickHouse structures." }, async () => result({
    schemas: query.findSchemas(), tables: query.findTables(), indexes: query.findIndexes(), constraints: query.findConstraints(), migrations: query.findMigrations(),
  }));
  server.registerTool("atlas_get_table_profile", {
    description: "Return a table with its columns, indexes, constraints, relations, migrations, readers, and writers.",
    inputSchema: { query: searchInput.query, project: filters.project },
  }, async ({ query: value, project }) => {
    const { node: table, candidates } = resolveSubject(query.findTables(),value,project);
    return result({ table, candidates, status:table ? "found" : candidates.length ? "ambiguous" : "not_found",
      profile: table ? query.findTableProfile(table.id) : { nodes: [], edges: [] } });
  });
  server.registerTool("atlas_find_migrations", { description: "List migrations and the structures they create, alter, or drop." }, async () => result({ migrations: query.findMigrations() }));
  server.registerTool("atlas_find_external_apis", { description: "List detected external API hosts." }, async () => result({ externalApis: query.findExternalApis() }));

  server.registerTool("atlas_find_async_flows", {
    description: "List detected Kafka or RabbitMQ topics, Bull/BullMQ queues, and background processors.",
  }, async () => result({ topics: query.findMessageTopics(), queues: query.findQueues(), processors: query.findProcessors() }));

  server.registerTool("atlas_find_async_flow", {
    description: "Find a topic, queue, CQRS message or schedule and return its publishers and handlers.",
    inputSchema: { query: searchInput.query, project: filters.project, job: z.string().optional() },
  }, async ({ query: value, job, project }) => {
    const { node: root, candidates } = resolveSubject(query.findAsyncRoots(),value,project);
    const flow = root ? query.findAsyncFlow(root.id, job) : { nodes: [], edges: [] };
    const delivered = flow.edges.some(e => e.from === root?.id && ["schedules", "delivers_to", "triggers"].includes(e.type));
    return result({ root, flow, status: root ? delivered ? "linked" : "missing_handler" : candidates.length ? "ambiguous" : "not_found",
      candidates });
  });

  server.registerTool("atlas_find_schedules", { description: "List cron, interval, timeout, repeatable queue, and Kubernetes scheduled jobs." }, async () => result({ schedules: query.findScheduledJobs() }));
  server.registerTool("atlas_find_delivery", { description: "List CI/CD workflows and runtime deployments." }, async () => result({ workflows: query.findWorkflows(), deployments: query.findDeployments() }));
  server.registerTool("atlas_find_environments", { description: "List detected development, staging, production, and custom runtime environments." }, async () => result({ environments: query.findEnvironments() }));

  server.registerTool("atlas_search", {
    description: "Search ranked viewer fields with optional scope, offset and limit. Set includeMetadata to also search raw metadata.",
    inputSchema: searchInput,
  }, async ({ query: value, ...options }) => result(querySearch(graph,value,options)));

  server.registerTool("atlas_project_summary", {
    description: "Return project identity, full graph statistics and scoped inventory. Choose a type for a page of exact IDs. appId filters HTTP and GraphQL only.",
    inputSchema: filters,
  }, async options => result({ project: graph.project, stats: graph.stats, inventory: queryInventory(graph, options),
    ...(graph.workspace ? { workspace:{id:graph.workspace.id,environment:graph.workspace.environment,revision:graph.workspace.revision,
      projects:graph.workspace.projects,issues:graph.workspace.issues,unmatchedRuntime:graph.workspace.unmatchedRuntime} } : {}) }));

  await server.connect(new StdioServerTransport());
  console.error(`Atlas MCP server ready: ${graphPath}`);
}
