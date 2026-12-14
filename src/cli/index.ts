#!/usr/bin/env node
import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Command } from "commander";
import { ATLAS_VERSION } from "../version.js";

const program = new Command();
program.name("atlas").description("Local architecture intelligence for NestJS projects").version(ATLAS_VERSION);

program.command("workspace").description("Check explicitly selected repositories")
  .command("check")
  .description("Validate workspace membership and declared bindings without scanning or writing a graph")
  .requiredOption("--workspace <file>", "workspace YAML file")
  .option("--json", "print a machine-readable report")
  .action(async ({ workspace, json }) => {
    const { checkWorkspace } = await import("../workspace/check.js");
    const result = await checkWorkspace(workspace);
    if (json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(["Atlas workspace", result.id, result.environment, result.status].filter(Boolean).join(" · "));
      for (const member of result.projects) {
        console.log([member.id, member.role, member.available ? member.version : "unavailable",
          member.applications.join(", "), member.root].filter(Boolean).join(" · "));
      }
      for (const link of result.bindings) {
        console.log([link.from, link.client, link.protocol, "→", link.target ?? "external/" + link.external].join(" "));
      }
      for (const issue of result.issues) console.log([issue.severity, issue.code, issue.detail].join(" · "));
    }
    if (result.status === "invalid") process.exitCode = 1;
  });

program.hook("preAction", async (_root, command) => {
  const { workspace, output } = command.opts();
  if (!workspace || command.name() === "check") return;
  if (command.getOptionValueSource("path") === "cli") {
    throw new Error("Choose --path <project> or --workspace <file>.");
  }
  const { checkWorkspace, workspaceOutput } = await import("../index.js");
  const check = await checkWorkspace(workspace, command.opts().ignore);
  if (!check.id) throw new Error("Cannot resolve workspace. Use atlas workspace check --workspace <file>.");
  const custom = command.getOptionValueSource("output") === "cli" ? output : undefined;
  const folder=workspaceOutput(workspace,check.id,custom);
  command.setOptionValue("output",folder);
  if (command.name()==="scan") return;
  // Old snapshots lack environment metadata. Check the graph in that case only.
  const meta=await readFile(resolve(folder,"metadata.json"),"utf8").then(raw=>JSON.parse(raw)).catch(()=>undefined);
  const identity=meta?.workspaceEnvironment ? {id:meta.projectName,environment:meta.workspaceEnvironment}
    : JSON.parse(await readFile(resolve(folder,"graph.json"),"utf8")).workspace;
  if (identity?.id!==check.id || identity.environment!==check.environment) {
    throw new Error("This snapshot belongs to a different workspace or environment. Run atlas scan --workspace with the same output options.");
  }
});

program.command("scan")
  .description("Scan a local NestJS project and generate its architecture graph")
  .option("--workspace <file>", "explicit workspace manifest")
  .option("-p, --path <path>", "project root", ".")
  .option("-o, --output <path>", "output directory relative to the project", ".atlas")
  .option("--format <format>", "output format", "json")
  .option("--ignore <pattern>", "exclude a gitignore pattern per project (repeatable)", (value: string, list: string[]) => [...list, value], [])
  .addHelpText("after", "\nLocal output includes source excerpts and paths. Keep the whole output directory private.")
  .option("--no-cache", "ignore the previous Atlas analysis and scan everything again")
  .option("--debug", "show diagnostic details", false)
  .action(async (options) => {
    if (options.format !== "json") throw new Error(`Unsupported format: ${options.format}. Use json.`);
    const { scanProject, scanWorkspace } = await import("../index.js");
    console.log("Atlas scan started");
    console.log("Local output includes source excerpts and paths. Keep reports and caches private.");
    const settings = {
      outputPath: options.output,
      incremental: options.cache,
      ignore: options.ignore,
      debug: options.debug,
      onProgress: ({ message }: { message: string }) => console.log(message),
    };
    const result = options.workspace ? await scanWorkspace({ ...settings, workspace: options.workspace })
      : await scanProject({ ...settings, projectPath: options.path });
    if (result.graph.workspace) {
      const { links, issues, revision } = result.graph.workspace;
      console.log("Workspace", revision.slice(0, 12), "· linked", links.filter(l => l.status === "linked").length, "of", links.length);
      if (result.metadata.reusedLinks!==undefined) console.log("Service links reused:",result.metadata.reusedLinks);
      for (const issue of issues) console.warn(issue);
    }
    console.log(`Graph created: ${result.graph.stats.totalNodes} nodes, ${result.graph.stats.totalEdges} edges`);
    if (result.graph.unresolvedEdges?.length) {
      console.warn("Unresolved links in graph.json (unresolvedEdges):", result.graph.unresolvedEdges.length);
    }
    console.log(`Risks detected: ${result.risks.length}`);
    console.log(`Viewer created: ${resolve(result.outputPath, "viewer", "index.html")}`);
    console.log(`System overview: ${resolve(result.outputPath, "viewer", "system.html")}`);
    console.log(`Request explorer: ${resolve(result.outputPath, "viewer", "flow.html")}`);
    console.log("Done");
  });

// Older single-project snapshots relied on dynamic scripts that are no
// longer served. Do not change a snapshot just because it was opened.
async function checkViewerEntry(file:string) {
  const html=await readFile(file,"utf8");
  if (html.includes("text/x-dc") || html.includes("./atlas-data.js")) {
    throw new Error("This viewer is from an earlier Atlas version. Run atlas scan again with the same project and output options.");
  }
}

program.command("open")
  .description("Open the generated static viewer")
  .option("--flow", "open the request explorer")
  .option("--system", "open the system overview")
  .option("--workspace <file>", "explicit workspace manifest")
  .option("-p, --path <path>", "project root", ".")
  .option("-o, --output <path>", "Atlas output directory relative to the project", ".atlas")
  .action(async ({ path, output, flow, system, workspace }) => {
    const { openBrowser } = await import("../server/open-browser.js");
    const file = resolve(path, output, "viewer", flow ? "flow.html" : system || workspace ? "system.html" : "index.html");
    await access(file);
    await checkViewerEntry(file);
    await openBrowser(file);
    console.log(`Opened ${file}`);
  });

program.command("serve")
  .description("Serve the generated viewer on localhost")
  .option("--system", "start on the system overview")
  .option("--workspace <file>", "explicit workspace manifest")
  .option("-p, --path <path>", "project root", ".")
  .option("-o, --output <path>", "Atlas output directory relative to the project", ".atlas")
  .option("--port <port>", "local port", "4317")
  .option("--open", "open the viewer in a browser", false)
  .action(async ({ path, output, port, open, system, workspace }) => {
    const numericPort = Number.parseInt(port, 10);
    if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535) throw new Error(`Invalid port: ${port}`);
    const { serveViewer } = await import("../server/viewer-server.js");
    const entry=system || workspace ? "system.html" : "index.html";
    await checkViewerEntry(resolve(path,output,"viewer",entry));
    await serveViewer(resolve(path, output, "viewer"), numericPort, entry);
    if (open) {
      const { openBrowser } = await import("../server/open-browser.js");
      await openBrowser(`http://localhost:${numericPort}`);
    }
  });

program.command("impact")
  .description("Trace consumers and related tests of an exact graph node")
  .requiredOption("--id <id>", "exact node ID")
  .option("--workspace <file>", "explicit workspace manifest")
  .option("-p, --path <path>", "project root", ".")
  .option("-o, --output <path>", "Atlas output directory relative to the project", ".atlas")
  .option("--project <id>", "only show consumers in this workspace member")
  .option("--depth <n>", "maximum relationship depth (1–32)", "12")
  .option("--limit <n>", "maximum returned paths (1–1000)", "200")
  .option("--format <format>", "json or markdown", "json")
  .action(async ({ id, path, output, project, depth, limit, format }) => {
    if (!["json", "markdown"].includes(format)) throw new Error("Use --format json or --format markdown.");
    if (!Number.isInteger(+depth) || +depth < 1 || +depth > 32 || !Number.isInteger(+limit) || +limit < 1 || +limit > 1000) {
      throw new Error("Use --depth 1–32 and --limit 1–1000.");
    }
    const { loadGraph, buildCatalog, indexCatalog, getImpact, impactMarkdown } = await import("../index.js");
    const result = getImpact(indexCatalog(buildCatalog(await loadGraph(path, output))), id, { project, depth: +depth, limit: +limit });
    console.log(format === "markdown" ? impactMarkdown(result) : JSON.stringify(result, null, 2));
    if (result.status === "not_found") process.exitCode = 1;
  });

program.command("search <query>")
  .description("Search the same objects as the viewer and print ranked JSON results")
  .option("--workspace <file>", "explicit workspace manifest")
  .option("-p, --path <path>", "project root", ".")
  .option("-o, --output <path>", "Atlas output directory relative to the project", ".atlas")
  .option("--include-metadata", "also match raw metadata including source previews")
  .option("--type <type>", "include matching IDs, e.g. table, service, external_api or risk")
  .option("--project <id>", "restrict search to one workspace member")
  .option("--app-id <id>", "restrict HTTP and GraphQL entries to one application")
  .option("--limit <n>", "number of results per page (1–1000)", Number)
  .option("--offset <n>", "zero-based offset within the matching results", Number)
  .action(async (value, { path, output, type, project, appId, limit, offset, includeMetadata }) => {
    if (!value.trim()) throw new Error("Expected a search query.");
    const { loadGraph, querySearch } = await import("../index.js");
    const graph = await loadGraph(path, output);
    console.log(JSON.stringify(querySearch(graph, value, { type, project, appId, limit, offset, includeMetadata }), null, 2));
  });

program.command("report")
  .description("Regenerate report.md from graph.json and risks.json")
  .option("--workspace <file>", "explicit workspace manifest")
  .option("-p, --path <path>", "project root", ".")
  .option("-o, --output <path>", "Atlas output directory relative to the project", ".atlas")
  .option("--json", "print a read-only inventory of node types and counts")
  .option("--type <type>", "include matching IDs, e.g. table, service, external_api or risk")
  .option("--project <id>", "restrict inventory to one workspace member")
  .option("--app-id <id>", "restrict HTTP and GraphQL entries to one application")
  .option("--limit <n>", "number of IDs per page (1–1000)", Number)
  .option("--offset <n>", "zero-based offset within the selected type", Number)
  .action(async ({ path, output, json, type, project, appId, limit, offset }) => {
    const { loadGraph, queryInventory, regenerateReport } = await import("../index.js");
    const options = { type, project, appId, limit, offset };
    if (json) {
      const graph = await loadGraph(path, output);
      console.log(JSON.stringify(queryInventory(graph, options), null, 2));
      return;
    }
    if (Object.values(options).some(value => value !== undefined)) throw new Error("Use --json with inventory filters.");
    console.log(`Report created: ${await regenerateReport(resolve(path), output)}`);
  });

program.command("merge-runtime")
  .description("Merge locally observed runtime links into the generated architecture graph")
  .option("--workspace <file>", "explicit workspace manifest")
  .option("-p, --path <path>", "project root", ".")
  .option("-o, --output <path>", "Atlas output directory relative to the project", ".atlas")
  .option("-i, --input <path>", "runtime JSONL file relative to the project")
  .action(async ({ path, output, input }) => {
    const { mergeRuntimeTrace } = await import("../index.js");
    const result = await mergeRuntimeTrace(path, output, input);
    console.log(`Runtime evidence merged: ${result.metadata.runtimeEvents ?? 0} observations`);
    console.log(`Graph updated: ${result.graph.stats.totalNodes} nodes, ${result.graph.stats.totalEdges} edges`);
  });

program.command("mcp")
  .description("Start the Atlas MCP server over stdio")
  .option("--workspace <file>", "explicit workspace manifest")
  .option("-p, --path <path>", "project root", ".")
  .option("-o, --output <path>", "Atlas output directory relative to the project", ".atlas")
  .action(async ({ path, output }) => {
    const { startMcpServer } = await import("../mcp/server.js");
    await startMcpServer(resolve(path), output);
  });

program.parseAsync(process.argv).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const diagnostic = error instanceof Error && process.argv.includes("--debug") ? error.stack : undefined;
  console.error(`Atlas error: ${diagnostic ?? message}`);
  process.exitCode = 1;
});
