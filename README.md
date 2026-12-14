# Atlas

Atlas is a local architecture intelligence engine for NestJS projects, developed by
[Digital Threads](https://github.com/Digital-Threads). It scans source code, builds a
typed graph of the application, highlights architectural risks, and provides a
browser viewer and MCP tools for exploring the result.

## Try it in a NestJS project

From the project root, run these commands with Node.js 22.13 or newer.

```bash
npx --yes @dthreads/atlas@latest scan
npx --yes @dthreads/atlas@latest open
```

Choose an HTTP request, select a step and inspect the source line. Open **Что затронет** to find callers and tests. The viewer uses Russian labels. Generated reports include source excerpts, so keep the `.atlas/` directory private.

![Atlas request path with source evidence](https://raw.githubusercontent.com/Digital-Threads/atlas/75b62338f38dcd406c7d88ce6cbebcbf49f9e4e6/docs/roadmap/screenshots/request-1280.png)

## What Atlas can show

Atlas helps answer practical questions about an unfamiliar backend:

- Which route calls which controller, service, and database table?
- Which code publishes to a Kafka topic, which consumer receives it, and what runs next?
- Which Bull queues and processors perform background work?
- Which cron jobs run, when do they start, and what do they trigger?
- What tables, columns, indexes, constraints, and migrations make up the data model?
- How do ClickHouse tables, materialized views, engines, partitions, sort keys, and TTL rules connect?
- What does delivery and runtime look like in development, staging, and production?
- How are NestJS modules and providers connected?
- Which environment variables and external APIs does the project use?
- Which services have no detected tests?
- Where are circular imports, direct database access, or incomplete route flows?

Scanning and viewing run locally without telemetry. **Keep the entire output
private**, including the viewer, JSON, Markdown and cache. It can include source
excerpts, file paths, SQL, internal names and literals. Add the output directory
to Git exclusions. Keep the server on loopback and avoid forwarding its port.
Review what you expose through an MCP client before connecting it to a model.

Atlas records environment keys and whether defaults exist, omitting comments
and values even from `.env.example`. It omits Secret payloads, probe commands
and container arguments from configuration summaries. Package metadata stores
script names in `scriptNames` and omits command bodies and dependency URLs. This cannot sanitize
arbitrary source, traces or user-provided names. Review any files before sharing.
Viewer dependency notices ship with each export in `viewer/THIRD-PARTY.txt`.

## Requirements

- Node.js 22.13 or newer
- A NestJS project written in TypeScript or JavaScript

## Installation

For repeated use, install the CLI globally.

```bash
npm install --global @dthreads/atlas
```

You can also run Atlas without a global installation:

```bash
npx @dthreads/atlas@latest --help
```

For local development from this repository:

```bash
git clone --branch v0.5.0 https://github.com/Digital-Threads/atlas.git
cd atlas
npm install
npm run build:cli
node dist/cli/index.js --help
```

## Quick start

Run Atlas from the root of a NestJS project:

```bash
atlas scan
atlas open
```

Or scan another directory:

```bash
atlas scan --path ../my-nest-app
atlas open --path ../my-nest-app
```

The scan creates a `.atlas` directory inside the analyzed project. `atlas open`
opens its static viewer in the default browser. If the browser restricts local
files, use the built-in local server:

```bash
atlas serve --path ../my-nest-app --port 4317 --open
```

Then open [http://localhost:4317](http://localhost:4317).

## Commands

### `atlas scan`

Scans a project and writes the graph, metadata, risks, report, and viewer.

```bash
atlas scan [--path <project>] [--output <directory>] [--ignore <pattern>]... [--no-cache] [--debug]
atlas scan --ignore "internal/" --ignore "**/*.mock.ts"
atlas scan --workspace atlas.workspace.yaml --ignore ".env*" --ignore "node_modules/"
```

`--path` defaults to the current directory. `--output` defaults to `.atlas`
relative to the project root. Use `--debug` to print non-fatal analyzer warnings.
When you choose a custom output directory, pass the same `--output` value to
`open`, `serve`, `report`, and `mcp`.

Atlas keeps a local file manifest and reuses the generated architecture graph when
the supported source and configuration files have not changed. A warm scan avoids
parsing the project again. Use `--no-cache` after changing analyzer configuration or
whenever you explicitly want a complete scan:

```bash
atlas scan --path ../my-nest-app --no-cache
```

The scanner respects rules from the project's root `.gitignore`. It also skips
dependencies, generated output, caches, temporary directories, Git worktrees,
symbolic links, and its own output directory. Nested `.gitignore` files are not
currently evaluated separately.

Each `--ignore` adds one gitignore-style exclusion relative to **each project
root**. Quote globs so the shell leaves them intact. Negation is rejected.
Repeat the options on each scan. Changing them invalidates cached analysis.
Workspace scans can check specific installed contract packages even when Git
ignores dependencies. Use `--ignore "node_modules/"` to disable that lookup.
Use a fresh output folder when changing disclosure scope. Older snapshots,
observation logs, excluded members and user files are never scrubbed in place.

### `atlas merge-runtime`

Merges locally observed runtime links with the static graph and regenerates the
viewer. Atlas stores the original graph in `cache/graph.static.json` when it
first merges a trace. Each JSONL file is a complete batch. Replacing the batch
removes observations absent from the new file. Preserve earlier lines when
accumulating observations. Invalid records abort the import. Existing link
evidence and inferred effects remain distinct from observed counts.

```bash
atlas merge-runtime [--path <project>] [--output <directory>] [--input <runtime.jsonl>]
```

The default input is `<project>/.atlas/runtime.jsonl`. Payloads, request bodies,
headers, message contents, and environment values are not recorded.

### `atlas open`

Opens `<project>/.atlas/viewer/index.html` in the default browser.

```bash
atlas open [--path <project>] [--output <directory>] [--flow | --system]
```

Both `atlas open` and `atlas open --system` start with the interactive overview.
For the request explorer, pick a route or use `atlas open --flow`. After upgrading
from the original viewer, repeat `atlas scan` with the same paths and options.
This rebuilds the HTML and scripts and preserves `theme.local.css`. Files left
by earlier releases are not needed by the new viewer. Use a fresh output
directory if you need an export containing only the current files.

Use Ctrl/Cmd+K to find a route. Select an arrow to inspect a call or a step
to see its source. The explorer follows supported static calls. An inferred
ORM operation does not confirm a database change. The interface is currently
in Russian. Keep the generated folder private since it includes code excerpts.

`atlas_find_flow` includes the same steps under `request` alongside the existing
`flow` graph. The graph can include structural context such as DTOs.

When multiple Nest applications share an address, use the application filter
or pick the result by its bootstrap file. An exact address with several matches
requires an explicit choice. The MCP tool returns `candidates` in that case.
Retry with the candidate's ID as `query`, or pass its `appId` with the original
address. Controllers without a known application remain searchable. Their
paths are marked partial when other applications have been identified.

#### Direct connections

In **Обзор → Связи объектов**, each cell represents an object. Its number
counts direct edges in the complete snapshot, including structural links.
Parallel edges count separately. A self-loop counts once in the total and
once in each direction. The dot marks a direct neighbour of your selection.

Use Ctrl/Cmd+K to filter by name, file or ID. Enter focuses the selected
cell. Arrow keys move the selection. Page Up and Page Down change pages.
Filter by project, type or direction, then use **На карте** to follow the
links or **Что затронет** to explore possible effects. Your selection is
part of the URL. Keep snapshot links private.

#### Path and trace

Open **Путь** in the system overview. Choose endpoints by ID, name, file or
project. To pick two objects on the map, select an object, use **Начать здесь**,
move to another object with **В центр**, then select **Построить путь**. The
map keeps the original arrow direction even when traversed backwards. Pick
an edge to inspect its evidence. **Трассировка** explores static branches
from one object. A branch can cross a queue or port. A delivery or database
change needs separate runtime evidence.

The MCP tool `atlas_find_path` takes exact `from` and `to` IDs, optional
`direction` (`outgoing`, `incoming`, `both`), `categories` (`calls`, `events`,
`data`, `external`, `structure`) and `maxDepth` (default 20, `null` for unlimited).
It returns `path.nodes`, `path.edges`, traversal flags in `reversed` and one
status from `found`, `same`, `missing`, `unreachable` or `limit`.

#### Database diagram

In the system overview choose **Данные**. Use the table picker to search all
tables by physical name, model or column. Filter by project, source and schema.
Select a relationship to see the two tables, key columns and direction. Use
**Поля** for all columns, **Ключи** for constraints and indexes, or **Код**
for read/write sites and their evidence. Browser Back restores the relationship.
**Все объекты** keeps the full catalog available, including models and migrations.

The diagram is based on declarations in the scan. It distinguishes ORM
associations and incomplete references from mapped keys. The live database
and the application of migrations are outside this check.

#### Migration history and ClickHouse

In **Данные → Миграции**, search by file, table, column or index. Narrow the
list by project and use **С удалением** to find destructive operations during
application. The list sorts by file path. The two directions show operations
in source order with line numbers. **Откат** reports what Atlas found in that
file. An empty section, a missing section and an unrecognized command are
distinct. A detected rollback does not guarantee data recovery. No commands
are run. To narrow history to one physical table use **История таблицы**
in the diagram. Browser Back restores the previous selection and filters.

Atlas recognizes SQL files in migration and DDL directories, common
`-- migrate:up` / `-- migrate:down` and Goose markers, separate `.down.sql`
files, literal driver calls, SQL templates and common Sequelize methods.
Dynamic SQL, helper calls and conditional execution can leave gaps. The
snapshot does not reconstruct the current database from these declarations.

Open **Данные → ClickHouse** to follow a materialized view from a source to
its destination. The panel identifies whose engine, partition, primary key,
sort key and TTL are shown. Only explicit clauses are displayed. References
outside the project remain visible by name. Select **На схеме** to open a
declared table. A view with its own engine can store results without a
separate `TO` target. Re-scan older projects to populate the new fields.

#### Infrastructure and schedules

In **system.html → Инфраструктура** choose a project and an environment.
**Без привязки** shows objects whose environment could not be determined.
The filter stays in effect when switching projects. A missing environment
has no resources until you change the filter.

- **Топология** follows one declared Ingress → Service → workload → container
  path. Select a card to inspect other matching resources, init containers,
  ports, probes, images and configuration. A selector can have several targets.
- **Расписания** includes NestJS decorators, Bull repeat registrations and
  Kubernetes CronJobs. Filter by kind or configuration state. For supported
  expressions Atlas shows a short explanation alongside the original schedule.
  Open an action to inspect the target, or its line number for the call site.
  A configured schedule cannot establish actual execution or success.
- **Сборка и CI** shows workflow jobs, explicit prerequisites, build stages,
  base images, build and publish relationships and deployment commands.
- **Конфигурация** links variable names, ConfigMap and Secret keys to consumers.
  The panel omits values. Access from code does not prove a deployment binding.
- **Сравнение** compares two environments by project, resource type, name
  and owner where available. Use **Только различия** to hide identical
  summaries, then open either side for details. Differences refer to the
  fields and links captured in this scan. Template expansion, live cluster
  state, actual traffic, CI results and secret value comparisons are outside
  the scope of this view.

Re-scan older projects for these details. Browser Back restores the selected
resource and filters. **Потоки → Расписания** opens the same schedule list.

#### Asynchronous messages

Open a topic or queue in **Потоки**. Choose an enqueue job when available
and inspect the sender, channel and receiving method. If there are several
receivers, pick one explicitly. The viewer distinguishes a missing receiver
and a conditional registration. Select the evidence line to inspect the
source or **Действия получателя** to trace downstream effects. A subscription
does not prove delivery.

#### Architecture risks

Open `system.html#tab=quality` for a severity-ordered list. Scope it to a
project, rule or severity and search for a file or an object. Each finding
shows the rule, the referenced object, the static evidence and a suggested
check. Jump to the call site when available, inspect impact or save a finding.
For an individual object, the inspector separates direct findings from those
on other objects in the same project and file. Missing or ambiguous references
stay unassigned. A missing test import does not prove the absence of tests.

#### Request explorer appearance

Open **Оформление** (the palette button beside search) to preview a palette and
corner style. **Применить** saves the choice for this project in the current
browser when storage is available. Escape discards the preview. **Сбросить**
followed by **Применить** restores the folder defaults.

For custom colors or dimensions, choose the default settings, then edit
`.atlas/viewer/theme.local.css` and reload the page. Atlas preserves this file
when it scans again. To share the same defaults across exports, edit
[`assets/viewer/theme.css`](assets/viewer/theme.css) in the source tree.

```css
:root {
  --default-accent: #9b315f;
  --default-chrome: #292132;
  --button-radius: 6px;
  --button-height: 40px;
  --card-radius: 10px;
}
```

The [shared controls](viewer/ui.tsx) use [one stylesheet](viewer/ui.css).
These settings apply to all three viewer entry points. The website has its own styles.

### `atlas workspace check`

Preview the repositories in a [version 1 workspace file](docs/roadmap/WORKSPACE.md#пример-состава).

```bash
atlas workspace check --workspace ./atlas.workspace.yaml
atlas workspace check --workspace ./atlas.workspace.yaml --json
```

Paths are relative to the manifest. Only listed roots are inspected. The preview
reads package versions, Nest CLI and Nx application declarations, and checks for
`src/main.ts` or `src/main.js` at the root and under `apps/*` or `services/*`.
It never executes project scripts or writes a graph. Use distinct IDs for two
checkouts. Repeated IDs, overlapping roots, missing required projects, unknown
projects and conflicting bindings produce `invalid` (exit 1). Missing optional
projects and unverified applications produce `partial` (exit 0). A `ready`
report confirms the manifest passed these checks. Bindings describe intended
connections for the selected environment.

### Scan related projects

```bash
atlas scan --workspace ./atlas.workspace.yaml
atlas open --workspace ./atlas.workspace.yaml
atlas serve --workspace ./atlas.workspace.yaml --open
atlas report --workspace ./atlas.workspace.yaml
atlas mcp --workspace ./atlas.workspace.yaml
```

The system overview is the workspace entry point. Select **Связи сервисов**
to inspect the caller, contract and implementation. Follow **Открыть путь**
to see source evidence. Use **Связи и влияние** and **Что затронет** for
reverse dependencies. Bookmarks and recent objects stay in the browser.

The output lives beside the manifest under `.atlas/workspaces/<id>`. A custom
`--output` is relative to the manifest. Use either `--workspace` or `--path`.
Atlas scopes member IDs as `project::local-id`. Use explicit bindings for
HTTP hosts, GraphQL endpoints and unary gRPC clients. The [workspace guide](docs/roadmap/WORKSPACE.md#что-распознаётся-сейчас)
covers GraphQL operations, ts-rest contracts, Kafka and NATS subscriptions,
Bull jobs and outbox writers. Select an outbox link to follow each configured
consumer group. A write to a store does not confirm delivery.

For a versioned RPC, inspect the lockfile, installed package and checked-out
source separately. Atlas can compare operations with local scalar proto3
request and response messages. It leaves more complex changes unverified.
For declared dependencies Atlas may inspect matching relative source files
in a package under the consumer's `node_modules` (no symlinks, up to 1 MiB per file).
Only load repositories and generated output that you are allowed to share.
Viewer files include source excerpts even when they are loaded on demand.

`atlas merge-runtime --workspace ./atlas.workspace.yaml` requires both exact
node IDs and a `workspaceRevision` equal to the current `graph.workspace.revision`
in every JSONL record. Use `schemaVersion: 1` for versioned records. The
single-project interceptor does not create these qualified records automatically.
Unassigned cross-project counts stay in `workspace.unmatchedRuntime`. A warm
workspace scan preserves imported evidence on an unchanged revision. A changed
revision or `--no-cache` builds a new static graph. Read `reusedLinks` in
`metadata.json` to check how many previous decisions were reused.

### Search a snapshot

```bash
atlas search 'POST /api/users' --path ./example --type route
atlas search 'GET /pages' --workspace ./atlas.workspace.yaml --project gateway --limit 25
```

Use the same search terms as in the viewer. JSON includes the revision, scope,
total, offset, limit and nextOffset. Fetch pages with `--offset` until nextOffset
is null. The default page size is 100, with a maximum of 1000. The `--app-id`
filter applies to HTTP and GraphQL entries. Matching raw metadata, including
source previews, requires `--include-metadata` or MCP `includeMetadata: true`.

MCP `atlas_search` returns ranked matches. `atlas_find_node` keeps the array of
nodes with the same paging fields. Pass `project` or a qualified ID when
`atlas_get_table_profile`, `atlas_find_flow` or `atlas_find_async_flow` returns
several candidates. Restart the stdio session to read a newly written snapshot.

### Inspect change impact

```bash
atlas impact --id table:User --format markdown
atlas impact --workspace ./atlas.workspace.yaml --id 'catalog::method:PageController.list' --project gateway
```

Use an exact ID from the inspector. The default output is JSON. Options
`--depth` (1–32, default 12) and `--limit` (1–1000, default 200) bound traversal.
`--project` filters consumers and preserves intermediate cross-project steps.
MCP clients call `atlas_get_impact` with the same `id`, `project`, `depth` and
`limit` fields. The result groups paths by project and access, identifies
entry points, and records incomplete coverage, cycles and truncation.
In **Потоки**, choose a gRPC contract and select a response field. The same
field is discoverable through the global search. For example, in the
[impact fixture](tests/fixtures/impact-system.mjs) try

```bash
atlas search 'Page.title' --type rpc_field --workspace ./atlas.workspace.yaml
atlas impact --workspace ./atlas.workspace.yaml \
  --id 'contract::rpc_field:shop.v1.Page.title@catalog.proto' --project gateway
```

The inspector shows entry points first. Expand intermediate paths for the
underlying methods. A field result distinguishes direct static access
(`field`), dependence on the operation without a detected read (`operation`)
and an uncertain binding (`potential`). Open a source line to check the
caller. The current parser covers simple scalar fields of local top-level
proto3 responses and exact member access or destructuring from an awaited
result. It recognizes named RxJS firstValueFrom and lastValueFrom imports.
Dynamically computed access, wrappers, streaming methods and nested or
imported message types require manual verification. A missing path or
matching version alone does not establish compatibility.

For topics, the result separates publishers and configured recipients and
keeps replicas in the same group. For a queue handler, the job name limits
which senders can reach it. Delivery remains unverified. A `table_only`
warning means the analyzer could not attribute access to the selected column.

Open **Проверки** for static links and a separate manual checklist. `tests`
contains file IDs and `evidence` for resolved imports, variable declarations
and method calls, each with the referenced target and line when available.
A link to the class may apply to a different method. `execution: "unverified"`
means Atlas has no result from a test runner. `checks` contains suggested
checks for affected entries. The Markdown export respects the current scope
and kind filter. General test associations also appear in `report.md`.

### `atlas serve`

Serves the generated viewer on localhost. No files are sent to an external server.

```bash
atlas serve [--path <project>] [--output <directory>] [--port 4317] [--open]
```

### `atlas report`

Regenerates `.atlas/report.md` from the current graph and risk data.

```bash
atlas report [--path <project>] [--output <directory>]
```

The report lists exact node IDs by type. IDs containing line breaks or Markdown
delimiters appear as JSON strings marked `ID (JSON)`. Tables,
ORM models and entities have separate lists. Services, providers, packages,
libraries and external APIs also have individual counts.

Use `--json` to read the inventory without rewriting the Markdown report.

```bash
atlas report --json --type table --limit 50 --offset 0
atlas report --workspace ./atlas.workspace.yaml --json --project gateway --type route
```

The result includes the snapshot revision, scope and counts for every type.
With `--type` it includes a page of IDs in graph order. The default page size is
100 and the maximum is 1000. Pass `nextOffset` as `--offset` until it is null.
Use `--app-id` to narrow HTTP and GraphQL entries, or `?` for unassigned entries.
All other counts keep their project scope. MCP exposes the same result as
`inventory` in `atlas_project_summary` with optional `project`, `appId`, `type`,
`limit` and `offset`. Its existing `stats` field describes the complete graph.

### `atlas mcp`

Starts a Model Context Protocol server over standard input/output.

```bash
atlas mcp [--path <project>] [--output <directory>]
```

## What Atlas detects

The NestJS adapter currently detects:

- projects, folders, files, packages, and imports;
- modules, controllers, services, providers, and dependency injection;
- DI token bindings through `@Inject`, `useClass`, `useExisting`, and `useFactory`, including factory dependencies;
- `forwardRef`, `forRoot`, `forRootAsync`, `register`, and `registerAsync` module wiring;
- routes, controller methods, service methods, and method calls;
- Kafka publishers and consumers declared with `ClientKafka`, KafkaJS, `@MessagePattern`, and `@EventPattern`;
- NestJS CQRS command, query, and event bus calls linked to their handlers;
- in-process events declared with `EventEmitter2` and `@OnEvent`;
- RabbitMQ handlers declared with `@RabbitSubscribe` and `@RabbitRPC`;
- Bull and BullMQ queues, producers, processors, and jobs;
- DTO fields, types, optional flags, validation decorators, and custom NestJS decorators;
- guards, pipes, interceptors, and middleware;
- Prisma, TypeORM, Sequelize, and Drizzle tables, columns, relations, indexes, constraints, and operations;
- SQL migrations, columns, indexes, keys, constraints, and foreign-key relationships;
- ClickHouse tables, materialized views, engines, partition/order keys, and TTL rules;
- NestJS cron/interval/timeout jobs, repeatable queue jobs, and Kubernetes CronJobs;
- GitHub Actions and GitLab CI workflows, reusable workflows, actions, jobs, dependencies, images, and deploy commands;
- Dockerfiles and Compose services, health checks, dependencies, networks, volumes, configs, and Secret names;
- Kubernetes workloads, init containers, probes, services, ingress, autoscaling, volumes, ConfigMaps, Secret names, Kustomize overlays, Helm metadata, and Argo CD applications;
- environment variable contracts and required keys without example values;
- external HTTP API hosts;
- unit test relationships;
- all seven MVP architecture risks: excessive service dependencies, missing service
  tests, too many external APIs, circular imports, large controllers, direct
  controller database access, and routes with no detected service flow.

Static analysis has limits. Runtime-generated providers, reflection, and indirect
calls may not always be resolved from source alone. Every inferred graph item
includes its source and confidence. Optional runtime evidence can confirm important
paths without replacing or hiding the static evidence.

## Optional runtime evidence

Static analysis should remain the default. For local development or integration
tests, Atlas also exports a small NestJS interceptor that records route/RPC handler
transitions. It only records graph identifiers, timestamps, and counters.

```ts
import {
  createNestRuntimeInterceptor,
  RuntimeTracer,
} from "@dthreads/atlas";

const tracer = new RuntimeTracer({
  outputPath: ".atlas/runtime.jsonl",
});

app.useGlobalInterceptors(createNestRuntimeInterceptor(tracer));
```

Call `await tracer.flush()` from the application's normal shutdown hook. Internal
transitions that cannot be observed by a NestJS interceptor can be recorded
explicitly:

```ts
tracer.edge(
  "method:CheckoutService.checkout",
  "message_topic:orders.created",
  "publishes_to",
);
```

Run the application or its integration tests, then merge the observations:

```bash
atlas merge-runtime
atlas serve
```

Runtime tracing is opt-in and local. Do not commit `runtime.jsonl` when architecture
names are confidential.

## Generated files

```text
.atlas/
  cache/
    files.json      Local incremental-scan manifest
  graph.json       Typed nodes and relationships
  metadata.json    Scan time, file counts, stack evidence
  risks.json       Detected risks and recommendations
  report.md        Human-readable architecture summary
  runtime.jsonl    Optional local runtime observations
  viewer/
    index.html                   Interactive system overview (default)
    system.html                  Interactive system overview
    flow.html                    Request explorer
    flow-data.js                 Request steps and evidence
    catalog-data.js              Objects and reverse relationships
    method-data.js               Single-project method excerpts and fallback
    method-data.<id>.js          Workspace excerpts loaded on demand per project
    theme.local.css              Preserved local overrides
    flow.js, flow.css            Compiled UI and styles
    theme.css                    Design tokens
    graph.json                   Raw typed architecture graph
```

The viewer works without a cloud backend. Deterministic scenes cover the system map,
request and asynchronous flows, complete data catalog and focused table ERD,
migrations, scheduled jobs, source files, risks, deployment, runtime topology,
environment comparison, and configuration contracts.

Use **Карта** to explore neighbouring services or objects. Select a link
to inspect its direction and evidence. **Путь** shows a chain between two
endpoints. **Трассировка** expands a selected branch and reports cycles
and limits. If a diagram cannot render, the text controls and code remain
available. All scripts are local and the viewer works without dynamic code
evaluation.

In **Компоненты → Дерево файлов**, browse folders or search by path. Select a
file to see declarations and methods, direct calls, upstream entry points, and
imports in each direction. Click a caller to open the call site. An import
can exist without a call. For conditional or parallel work, use **Выбрать
ветку** or the path icon in the request map to inspect a specific call site.
These controls describe alternatives found in the source. They do not predict
which condition will hold at runtime.

Browser Back restores the chosen code view, results page and selection in the
same snapshot. Saved scroll positions live in browser history and are ignored
when the revision changes. To compare RPC destinations across environments,
scan each manifest into a separate output and open the corresponding overview.
Compare the installed contract version with the source version at the RPC step.
Each overview reflects a single scanned environment.

The [design prototype](docs/design/atlas-viewer-prototype.html) is a historical
reference. Generated views use the scanned data and the compiled React viewer.

## MCP integration

First scan the project, then configure an MCP-compatible client to launch Atlas.
For a globally installed package:

```json
{
  "mcpServers": {
    "atlas": {
      "command": "atlas",
      "args": ["mcp", "--path", "/absolute/path/to/project"]
    }
  }
}
```

Without a global installation:

```json
{
  "mcpServers": {
    "atlas": {
      "command": "npx",
      "args": ["-y", "@dthreads/atlas", "mcp", "--path", "/absolute/path/to/project"]
    }
  }
}
```

The server exposes these tools:

- `atlas_find_node`
- `atlas_get_node`
- `atlas_get_impact`
- `atlas_get_dependencies`
- `atlas_get_dependents`
- `atlas_find_path`
- `atlas_find_routes`
- `atlas_find_flow`
- `atlas_find_async_flows`
- `atlas_find_async_flow`
- `atlas_find_tables`
- `atlas_find_data_model`
- `atlas_get_table_profile`
- `atlas_find_migrations`
- `atlas_find_schedules`
- `atlas_find_delivery`
- `atlas_find_environments`
- `atlas_find_external_apis`
- `atlas_search`
- `atlas_project_summary`

The MCP server only reads the generated `.atlas/graph.json` file. It does not need a
token or network connection.

## Development

Install dependencies and run the complete check:

```bash
npm install
npm run check
```

Useful commands:

```bash
npm run dev          # public Next.js website
npm run dev:cli -- scan --path ./tests/fixtures/nest-app
npm run build:cli    # CLI and library package
npm run build:offline  # open outputs/offline/index.html in a browser
npm run build:website  # builds the CLI, a public sample, and the production site
node tests/website-browser.mjs  # Chromium, requires the production build
node tests/keyboard-browser.mjs
node tests/lab/product.mjs --series  # browser timings on an idle machine
npm test
npm run test:performance
npm run lint
npm run typecheck
```

The tests scan a representative NestJS fixture, validate route-to-database,
publisher-to-consumer, DI-token, CQRS, runtime, migration, schedule, path, and delivery flows, exercise all 20 MCP
tools, verify architecture and deployment risks, and check that synthetic test
values are absent from the generated configuration summaries and logs. The performance suite generates 1,000 TypeScript
files, 100 controllers, 300 services, and 1,000 routes; it also checks warm-scan
reuse, indexed graph and path queries, viewport culling, and bounded animation.

The detailed MVP requirements and their automated evidence are listed in
[`docs/PRD-COMPLIANCE.md`](docs/PRD-COMPLIANCE.md).

## Privacy and security

- Analysis and visualization are local by default.
- Environment variable names may appear in the graph. Values and comments from
  environment files, including `.env.example`, are omitted.
- Kubernetes Secret keys may appear, but Secret values never do.
- `.env`, source files, and graph data are never uploaded by Atlas.
- The local viewer server binds to loopback only.
- There is no telemetry or account system.

Review generated artifacts before publishing them because filenames, route names,
API hosts, and source previews can still describe internal architecture.

## Contributing

Issues and pull requests are welcome. Keep changes focused, add tests for changed
analysis behavior, and run `npm run check` before opening a pull request.

## License

[MIT](LICENSE), maintained by Digital Threads.
