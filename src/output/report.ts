import { describeTest, testSites } from "../core/test-evidence.js";
import { queryInventory } from "../core/inventory.js";
import type { ArchitectureGraph, ArchitectureRisk, GraphNodeType } from "../core/types.js";

const sections = [
  ["module","Modules"], ["controller","Controllers"], ["service","Services"], ["provider","Providers"],
  ["route","Routes"], ["graphql_operation","GraphQL operations"],
  ["model","Models"], ["entity","Entities"], ["table","Tables"], ["schema","Schemas"],
  ["index","Indexes"], ["constraint","Constraints"], ["migration","Migrations"],
  ["scheduled_job","Scheduled Jobs"], ["deployment","Deployments"], ["package","Packages"],
  ["library","Libraries"], ["external_api","External APIs"], ["risk","Risks"],
] as const satisfies readonly [GraphNodeType,string][];

function inline(value: string) {
  return value.replace(/[\r\n\u2028\u2029]+/g, " ");
}

// Markdown folds line breaks in code spans. Encode unusual IDs without changing graph identity.
function identifier(label: string, value: string) {
  const encoded = value.trim() !== value || /[`\r\n\t\u2028\u2029]/.test(value);
  const text = encoded ? JSON.stringify(value).replace(/[`\u2028\u2029]/g,
    c => "\\u" + c.charCodeAt(0).toString(16).padStart(4,"0")) : value;
  return label + (encoded ? " (JSON)" : "") + " `" + text + "`";
}

export function generateReport(graph: ArchitectureGraph, risks: ArchitectureRisk[]): string {
  const { counts, revision } = queryInventory(graph);
  const buckets = new Map<GraphNodeType, ArchitectureGraph["nodes"]>();
  for (const node of graph.nodes) {
    const group = buckets.get(node.type) ?? [];
    group.push(node);
    buckets.set(node.type, group);
  }
  const byType = (type: GraphNodeType) => buckets.get(type) ?? [];
  const lines = [
    `# Atlas Architecture Report: ${graph.project.name}`,
    "",
    `Generated: ${graph.project.createdAt}`,
    identifier("Snapshot:", revision),
    `Project root: \`${graph.project.root}\``,
    `Detected stacks: ${graph.project.detectedStacks.join(", ") || "none"}`,
    "",
    "## Summary",
    "",
    `- Nodes: ${graph.stats.totalNodes}`,
    `- Edges: ${graph.stats.totalEdges}`,
    ...sections.map(([type,title]) => "- " + title + ": " + counts[type]),
    "",
  ];
  if (graph.workspace) {
    const { projects, revision, environment, links, issues } = graph.workspace;
    lines.push("## Workspace", "", environment + " · " + revision, "");
    for (const p of projects) lines.push("- " + p.id + " · " + (p.revision ?? "missing") +
      (p.commit ? " · Git " + p.commit : ""));
    if (graph.workspace.packages?.length) {
      lines.push("", "### Contract packages", "");
      for (const p of graph.workspace.packages) lines.push("- " + p.consumer + " → " + p.provider +
        " · declared " + p.requested + " · lock " + (p.installed ?? "?") + " · installed " + (p.packageVersion ?? "?") + " · source " + p.version +
        " · " + p.status + " · resolved " + p.resolved + "/" + p.candidates);
    }
    lines.push("", "### Service calls", "");
    for (const link of links) {
      lines.push("- " + [link.source, "→", link.destination ?? "?", link.operation, link.status, link.observations && ("observations "+link.observations), link.reason, link.endpoint, link.candidates?.join(", "),
        link.addressConflict && ("path mismatch, compare only: "+link.addressConflict.operation+" "+link.addressConflict.site.file+"#"+link.addressConflict.site.startLine),
        link.externalScope && ("declared for "+link.externalScope), link.dynamicPath && "dynamic path",
        link.outbox && ["outbox",link.outbox.store,link.outbox.transport,link.outbox.cluster,"configured only"].join(" "),
        link.channel && [link.protocol,link.channel.cluster,link.channel.group,"configured only"].join(" "),
        link.site.file + "#" + link.site.startLine, link.contract?.file,
        link.contract && ["lock",link.contract.installed ?? "?", "package",link.contract.packageVersion ?? "?",
          "source",link.contract.version ?? "?",link.contract.comparison,link.contract.client?.file].filter(Boolean).join(" "),
        link.server?.file].filter(Boolean).join(" "));
    }
    if (graph.workspace.unmatchedRuntime?.length) {
      lines.push("", "### Unassigned observations", "");
      for (const event of graph.workspace.unmatchedRuntime) lines.push("- "+inline(event.from+" → "+event.to+" · "+event.type+" × "+event.count));
    }
    for (const issue of issues) lines.push("- " + issue);
    lines.push("");
  }
  if (!graph.project.detectedStacks.length) {
    lines.push("## Warnings", "", "No supported framework architecture was detected. The report contains the basic project and file graph only.", "");
  }
  for (const [type, title] of sections) {
    if (type === "risk" || type === "scheduled_job") continue;
    addNodeSection(lines, title, byType(type));
  }
  addNodeSection(lines, "RPC response fields", byType("rpc_field"));
  addNodeSection(lines, "Materialized Views", byType("materialized_view"));
  addNodeSection(lines, "ClickHouse", graph.nodes.filter((node) => node.framework === "clickhouse" && ["database", "schema", "table", "materialized_view"].includes(node.type)), (node) => {
    const details = [node.metadata?.engine, node.metadata?.partitionBy ? `PARTITION BY ${String(node.metadata.partitionBy)}` : "", node.metadata?.orderBy ? `ORDER BY ${String(node.metadata.orderBy)}` : "", node.metadata?.ttl ? `TTL ${String(node.metadata.ttl)}` : ""].filter(Boolean).join(" · ");
    return `${node.label}${details ? ` — ${details}` : ""}${node.file ? ` — \`${node.file}\`` : ""}`;
  });
  addNodeSection(lines, "Scheduled Jobs", byType("scheduled_job"), (node) => `${node.label} — ${String(node.metadata?.humanSchedule ?? node.metadata?.expression ?? "configured schedule")}${node.file ? ` — \`${node.file}\`` : ""}`);
  addNodeSection(lines, "CI/CD Workflows", [...byType("workflow"), ...byType("pipeline_job")]);
  addNodeSection(lines, "Runtime Environments", byType("environment"));
  addNodeSection(lines, "Containers", byType("container"));
  addNodeSection(lines, "Environment Variables", byType("environment_variable"));
  lines.push("## Related tests", "", "Static links only. Execution and coverage are unverified.", "");
  let linked = false;
  for (const edge of graph.edges ?? []) {
    for (const site of testSites(edge) ?? []) {
      linked = true;
      lines.push("- " + identifier("Test",edge.from) + " · " + describeTest(site, identifier("Target",edge.to)));
    }
  }
  if (!linked) lines.push("No test links found. Review affected entry points manually.");
  lines.push("", "## Risks", "");
  if (!counts.risk && !risks.length) lines.push("No risks detected by the current rule set.", "");
  const details = new Map(risks.map(item => [item.id, item]));
  for (const node of byType("risk")) {
    const item = details.get(node.id);
    if (!item) {
      lines.push("### " + inline(node.label) + " · " + identifier("ID", node.id), "", "Risk details unavailable for this snapshot.", "");
      continue;
    }
    addRisk(lines, item);
    details.delete(node.id);
  }
  if (details.size) {
    lines.push("## Additional risk records", "", "These IDs are absent from the graph and excluded from the summary.", "");
    for (const item of details.values()) addRisk(lines, item);
  }
  lines.push("---", "", "Generated locally by Atlas. No source code was uploaded.", "");
  return lines.join("\n");
}

function addRisk(lines: string[], item: ArchitectureRisk) {
  lines.push("### " + item.severity.toUpperCase() + " · " + inline(item.title) + " · " + identifier("ID", item.id), "",
    identifier("Rule:", item.type), identifier("Object:", item.nodeId ?? "unresolved"), "",
    item.description, "", "Recommendation: " + item.recommendation, "");
}

function addNodeSection(lines: string[], title: string, nodes: ArchitectureGraph["nodes"], format = (node: ArchitectureGraph["nodes"][number]) => `${node.label}${node.file ? ` — \`${node.file}\`` : ""}`) {
  lines.push(`## ${title}`, "");
  if (!nodes.length) lines.push("None detected.", "");
  else for (const node of nodes) lines.push("- " + inline(format(node)) + " · " + identifier("ID", node.id));
  lines.push("");
}
