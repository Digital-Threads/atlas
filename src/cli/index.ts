#!/usr/bin/env node
import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chooseProjects, russian } from "./select-projects.js";
import { Command } from "commander";
import { ATLAS_VERSION } from "../version.js";

const program = new Command();
program.name("atlas").description("Local architecture intelligence for NestJS projects").version(ATLAS_VERSION);

const workspaceCommand=program.command("workspace").description("Check repositories and compare workspace reports");
workspaceCommand.command("compare <before> <after>")
  .description("Compare service links in two local Atlas output directories")
  .option("--json","print a machine-readable comparison")
  .action(async (before,after,{json})=>{
    const {compareWorkspaceLinks,loadGraph}=await import("../index.js");
    const read=async(path:string)=>{
      const report=(await loadGraph(path,".")).workspace;
      if(!report || !Array.isArray(report.links)) throw new Error("Expected a workspace report in "+path);
      return report;
    };
    const diff=compareWorkspaceLinks(await read(before),await read(after));
    if(json) return console.log(JSON.stringify(diff,null,2));
    for(const s of [diff.before,diff.after]) console.log(s.id,s.environment,"· linked",s.linked,"of",s.total,"· external",s.external);
    console.log("Changed",diff.changes.length,"· unchanged",diff.unchanged);
    for(const change of diff.changes) {
      const label=(v:typeof change.from)=>v ? [v.operation,v.status,v.reason,v.handler ?? v.destination,v.group].filter(Boolean).join(" ") : "—";
      console.log(change.file+" L"+change.line,change.client,"·",label(change.from),"→",label(change.to));
    }
  });
workspaceCommand.command("setup")
  .description("Review HTTP destinations from discovery or reuse verified rules in future scans")
  .option("-p, --path <directory>", "discovery root", ".")
  .option("-o, --output <directory>", "report relative to the root", ".atlas")
  .option("--from <file>", "import verified bindings and channels from this workspace")
  .option("--replace", "replace existing local rules when importing")
  .option("--accept <numbers>", "confirm specific numbered suggestions, e.g. 1,3")
  .action(async options=>(await import("./workspace-setup.js")).setupWorkspace(options));
workspaceCommand.command("check")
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
  .description("Find local projects and generate an architecture graph")
  .option("--all", "scan all discovered projects without a prompt")
  .option("--projects <selection>", "scan project IDs or numbers, e.g. api,worker or 1,3-5")
  .option("--single", "treat the input folder as one project")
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
    if([options.workspace,options.all,options.single,options.projects!==undefined].filter(Boolean).length>1)
      throw new Error("Choose only one of --workspace, --single, --all or --projects.");
    const selection=options.workspace || options.single ? undefined : await chooseProjects(options);
    if(selection)console.log((russian ? "Выбрано проектов и папок с кодом · " : "Projects and source directories selected · ")+selection.projects.length+(russian ? " из " : " of ")+selection.discovered);
    const result = options.workspace ? await scanWorkspace({ ...settings, workspace: options.workspace })
      : selection ? await scanWorkspace({...settings,...selection})
      : await scanProject({ ...settings, projectPath: options.path });
    if (result.graph.workspace) {
      const { links, issues, revision, projects } = result.graph.workspace;
      console.log((russian ? "Папки с файлами · " : "Directories with files · ")+projects.filter(p=>p.files>0).length+(russian ? " из " : " of ")+projects.length+
        (russian ? " · с HTTP-маршрутами " : " · with HTTP routes ")+projects.filter(p=>p.routes>0).length);
      if(options.workspace)console.log((russian ? "Состав задан в " : "Project list from ")+options.workspace+(russian ? ". Для поиска соседних проектов запустите atlas scan без --workspace." : ". Run atlas scan without --workspace to discover adjacent projects."));
      console.log("Workspace", revision.slice(0, 12), "· linked", links.filter(l => l.status === "linked").length, "of", links.length);
      const inferred=links.filter(l=>l.automatic).length;
      if(inferred)console.log(russian?"Из них по коду, без проверки адреса при запуске ·":"Inferred from source, runtime address unverified ·",inferred);
      const review=links.filter(l=>l.status!=="external" && l.status!=="linked");
      if(review.length)console.log(russian?"Требуют проверки ·":"Needs review ·",review.length,russian?"→ Карта → Связи сервисов":"→ Map → Service connections");
      const grpc=review.filter(l=>l.protocol==="grpc" && l.status==="unresolved");
      if(grpc.length) {
        const counts=new Map<string,number>();
        for(const link of grpc) {
          const state=link.review?.deployment?.state;
          const reason=link.reason==="client_registration_conflict" || link.reason==="client_registration_unverified"
            ? (russian?"проверить регистрацию клиента":"check client registration") :
            state==="no_source" ? (russian?"в проекте получателя нет исходников":"no receiver sources in scan") :
            state==="outside" ? (russian?"нет проекта с таким именем":"no project matches the service name") :
            state==="missing_method" ? (russian?"метод не найден в этой ревизии":"method absent from scanned revision") :
            link.reason==="unverified_rpc_address" ? (russian?"проверить адрес сервера":"verify server address") :
            link.reason==="shared_sender" ? (russian?"несколько отправителей":"multiple senders") :
            link.reason==="unknown_service" ? (russian?"не найдено имя сервиса":"service name missing") :
            link.reason==="unknown_sender" ? (russian?"неизвестен отправитель":"unknown sender") :
            link.review && !link.review.possibleEntries.length ? (russian?"нет совпадений в коде сервера":"no matching server code") :
            (russian?"проверить привязку":"check binding");
          counts.set(reason,(counts.get(reason)??0)+1);
        }
        console.log("gRPC · "+[...counts].map(([reason,n])=>reason+" "+n).join(" · "));
      }
      const {localRules,proposals}=result.graph.workspace;
      if (localRules) console.log(".atlas/links.json ·",result.graph.workspace.environment,
        "·",localRules.bindings,"HTTP/RPC ·",localRules.channels,russian ? "каналов · пропущено" : "channels · skipped",localRules.skipped);
      for(const rule of localRules?.ignored ?? []) console.log("  "+rule.kind+" #"+rule.number,
        rule.reason==="moved" ? (russian ? "· путь проекта изменился" : "· project directory changed") :
          (russian ? "· проект отсутствует в выборке" : "· project not selected"));
      if (proposals?.length) console.log((russian ? "Предложений по связям · " : "Suggested rules · ")+proposals.length+
        (russian ? ". Проверить без YAML → " : ". Review without YAML → ")+"atlas workspace setup");
      const conflicts=links.filter(l=>l.addressConflict);
      const external=links.filter(l=>l.status==="external").length;
      if (external) console.log(russian ? "Внешние вызовы по настройкам ·" : "Configured external calls ·",external);
      for (const link of conflicts) {
        const {operation,site}=link.addressConflict!;
        console.log(russian ? "Пути не совпадают ·" : "Path mismatch ·",link.operation,link.site.file+"#"+link.site.startLine,
          "↔",operation,site.file+"#"+site.startLine);
      }
      const pending=links.filter(l=>l.review && !l.addressConflict && l.protocol==="http");
      if (pending.length) {
        const configs=pending.filter(l=>l.configuration).length;
        console.log((russian ? "Проверить HTTP · адрес из кода " : "Review HTTP calls · host in code ")+(pending.length-configs)+
          (russian ? " · из настроек " : " · from configuration ")+configs+
          (russian ? " · Карта → Связи сервисов" : " · Map → Service connections"));
      }
      if (result.metadata.reusedLinks!==undefined) console.log("Service links reused:",result.metadata.reusedLinks);
      for (const issue of issues) console.warn(issue);
    }
    console.log(`Graph created: ${result.graph.stats.totalNodes} nodes, ${result.graph.stats.totalEdges} edges`);
    if (result.graph.unresolvedEdges?.length) {
      console.warn("Unresolved links in graph.json (unresolvedEdges):", result.graph.unresolvedEdges.length);
    }
    console.log(`Risks detected: ${result.risks.length}`);
    console.log(`Viewer created: ${resolve(result.outputPath, "viewer", "index.html")}`);
    const output=resolve(result.outputPath);
    const quoted=process.platform==="win32" ? '"'+output+'"' : "'"+output.replaceAll("'","'\\''")+"'";
    const next="atlas open"+(output===resolve(".atlas") ? "" : " --output "+quoted);
    console.log((russian ? "Открыть обзор проекта → " : "Open the project overview → ")+next);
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
  .option("--flow", "open flow.html on the overview, then choose a request")
  .option("--system", "open the system overview")
  .option("--workspace <file>", "explicit workspace manifest")
  .option("-p, --path <path>", "project root", ".")
  .option("-o, --output <path>", "Atlas output directory relative to the project", ".atlas")
  .action(async ({ path, output, flow, system, workspace }) => {
    const { openBrowser } = await import("../server/open-browser.js");
    const file = resolve(path, output, "viewer", flow ? "flow.html" : system || workspace ? "system.html" : "index.html");
    await access(file);
    await checkViewerEntry(file);
    try {
      await openBrowser(file);
    } catch (cause) {
      throw new Error([
        "Could not start a browser. Open the following local file manually:",
        file,
        "Or run atlas serve with the same project and output options and visit the printed URL.",
      ].join("\n"), { cause });
    }
    console.log(`Opened ${file}`);
  });

program.command("serve")
  .description("Serve the generated viewer on localhost")
  .option("--system", "start on the system overview")
  .option("--workspace <file>", "explicit workspace manifest")
  .option("-p, --path <path>", "project root", ".")
  .option("-o, --output <path>", "Atlas output directory relative to the project", ".atlas")
  .option("--port <port>", "local port (0 selects an available port)", "4317")
  .option("--open", "open the viewer in a browser", false)
  .action(async ({ path, output, port, open, system, workspace }) => {
    const numericPort = Number(port);
    if (!/^\d+$/.test(port) || numericPort > 65535) throw new Error(`Invalid port: ${port}`);
    const { serveViewer } = await import("../server/viewer-server.js");
    const entry=system || workspace ? "system.html" : "index.html";
    await checkViewerEntry(resolve(path,output,"viewer",entry));
    const server = await serveViewer(resolve(path, output, "viewer"), numericPort, entry);
    if (open) {
      const { openBrowser } = await import("../server/open-browser.js");
      const address = server.address();
      const url = `http://localhost:${address && typeof address === "object" ? address.port : numericPort}`;
      try {
        await openBrowser(url);
      } catch {
        console.warn(`Could not start a browser. The viewer is running. Open ${url} manually.`);
      }
    }
  });

program.command("impact")
  .description("Trace consumers and related tests of an exact graph node")
  .requiredOption("--id <id>", "exact node ID")
  .option("--workspace <file>", "explicit workspace manifest")
  .option("-p, --path <path>", "project root", ".")
  .option("-o, --output <path>", "Atlas output directory relative to the project", ".atlas")
  .option("--project <id>", "only show consumers in this workspace member")
  .option("--all-entries", "one example per reachable entry and kind, ignoring depth and path limits")
  .option("--depth <n>", "maximum relationship depth (1–32)", "12")
  .option("--limit <n>", "maximum returned paths (1–1000)", "200")
  .option("--format <format>", "json or markdown", "json")
  .action(async ({ id, path, output, project, depth, limit, allEntries, format }) => {
    if (!["json", "markdown"].includes(format)) throw new Error("Use --format json or --format markdown.");
    if (!Number.isInteger(+depth) || +depth < 1 || +depth > 32 || !Number.isInteger(+limit) || +limit < 1 || +limit > 1000) {
      throw new Error("Use --depth 1–32 and --limit 1–1000.");
    }
    const { loadGraph, buildCatalog, indexCatalog, getImpact, impactMarkdown } = await import("../index.js");
    const result = getImpact(indexCatalog(buildCatalog(await loadGraph(path, output))), id, { project, depth: +depth, limit: +limit, allEntries });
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
