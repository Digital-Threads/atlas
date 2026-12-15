# Atlas

Atlas is a local architecture intelligence engine for NestJS projects, developed by
[Digital Threads](https://github.com/Digital-Threads). It scans source code, builds a
typed graph of the application, highlights architectural risks, and provides a
browser viewer and MCP tools for exploring the result.

[Product guide](https://github.com/Digital-Threads/atlas/blob/v0.5.1/docs/PRODUCT.en.md) · [Как работает Atlas · руководство на русском с примерами и снимками экрана](https://github.com/Digital-Threads/atlas/blob/v0.5.1/docs/PRODUCT.md)

## Try it in a NestJS project

From the project root, run these commands with Node.js 22.13 or newer.

```bash
npx --yes @dthreads/atlas@latest scan
npx --yes @dthreads/atlas@latest open
```

Start in **Overview**. Choose **Explore a module**, **Follow a request** or **Inspect a table** when available. Click a search example from your code, or paste a path such as `PATCH /api/users/42`. Select a step to inspect its source line. Open **Change impact** to find callers and tests. The viewer follows your browser language (Russian for `ru`, English otherwise). Switch with **EN** or **RU** in the header. The choice is saved locally when browser storage is available. Use `?lang=en` or `?lang=ru` before the URL fragment to override it. Generated reports include source excerpts, so keep the `.atlas/` directory private.

![Atlas overview with entry points from a sample NestJS project](https://raw.githubusercontent.com/Digital-Threads/atlas/v0.5.1/docs/guide/overview-en.png)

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
git clone --branch v0.5.1 https://github.com/Digital-Threads/atlas.git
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

In WSL, if `xdg-open` is unavailable or exits with an error, Atlas tries
`wslview` or Windows Explorer. If Windows cannot access local files, run
`atlas serve` with the same project or workspace options, keep the terminal
open and paste the printed URL into your browser. Stop the server with Ctrl+C.

In the development build, run `atlas scan` in a parent directory to choose
which projects to include. Use an [explicit workspace](#scan-related-projects)
to save the selection and specify destinations for calls between services.
To inspect just one service, use its root for both `atlas scan --path ./my-service`
and `atlas open --path ./my-service`.

## Commands

### `atlas scan`

Scans a project and writes the graph, metadata, risks, report, and viewer.

```bash
atlas scan [--path <project>] [--output <directory>] [--ignore <pattern>]... [--no-cache] [--debug]
atlas scan --ignore "internal/" --ignore "**/*.mock.ts"
atlas scan --workspace atlas.workspace.yaml --ignore ".env*" --ignore "node_modules/"
```

When the current directory contains several repositories, run `atlas scan`
from their common parent. Atlas lists independent roots before indexing.
Press Enter for all, enter numbers such as `1,3-5` for a subset or `q` to cancel.
Use `atlas scan --all` or `atlas scan --projects api,worker` for unattended
runs. No fixed project count applies. Then run `atlas open` in the same folder.

Discovery stops at a package or repository boundary, so nested packages in a
monorepo stay together. Loose source folders alongside repositories are also
listed. Hidden directories, dependencies, ignored paths, generated output and
symlinks are skipped during discovery. Use `--single` for one combined tree.
An explicit `--workspace` keeps its declared members and bindings. Use it to
describe service destinations and message channels. A matching topic name
alone cannot establish message delivery.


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

All three entry points start on the overview. A direct link containing a valid
route ID opens that request and its selected step. After upgrading
from the original viewer, repeat `atlas scan` with the same paths and options.
This rebuilds the HTML and scripts and preserves `theme.local.css`. Files left
by earlier releases are not needed by the new viewer. Use a fresh output
directory if you need an export containing only the current files.

Start in **Overview → Explore a module**. **Modules** lists NestJS `@Module`
declarations by project. Search by module name, route or class. In the sample,
search for `UsersController` and open **AppModule**. A feature and its owning
module can have different names.

- **Entry points** groups requests, gRPC methods, schedules and messages by handler. Search
  within the module or choose a category to filter the list.
- **Members** shows controllers, providers and conditional registrations.
- **Dependencies** lists imports, exports and modules that import this one.
- **Data and calls** groups possible reads, writes, API calls and outgoing
  messages across this module's entry points. Choose a resource and a handler
  to see one path to a call site, including nested callbacks. Select
  **Compare paths to this line** for alternative call chains. When available,
  **Transaction boundaries in code** links to early exits, commit and rollback.
  Check the actual outcome separately in runtime data. The test list
  shows references to the module, classes and methods.
- **Scan limits** shows where runtime choices, external packages or unresolved
  declarations affect the result. The count refers to registration notes.

In the system search, choose **Modules** to find the module that registers
a matching controller. Use **API & events** to narrow results to operations.
A concrete URL can match a simple `:id` segment. Check the project and HTTP
method when several patterns match. URL matching is a discovery aid only.
Use example data in paths because the viewer saves searches in the URL.

Choose an HTTP request to see its controller and method checks, application
settings, calls, possible effects and return type. Select the line by a
`return` or `throw` to inspect the source. Runtime filters and interceptors can
change the response. Under **Branches outside the main path**, choose a call to
follow a specific callback or error branch. **Back to main path** and
**Back to module** restore context. A recognized schedule, event or queue
consumer can open a handler path from its trigger. In the table's **Code**
view, **Separate branches and background jobs** lists possible accesses
outside direct request counts. A possible write does not establish a commit.

In **Source**, **API & events** and **Favorites**, use the search box below the
section heading to stay in that list. Choose a project and type, then search
by name or file. The quick filters count matches for the current search.
Results identify the project and source when available. Enter or Down focuses
the first result. Up from the first row returns to the section search.
**Back to list** and browser Back restore the list, including additional pages
you loaded. The URL keeps filters and search text. Scroll and focus are local
to the browser history entry.

**Favorites** combines bookmarks with up to 20 recently opened objects.
**Bookmarks** and **Recent** can overlap. **All** lists each object once.
Clearing recent items preserves bookmarks. Removing bookmarks preserves
recent items. Both actions ask for confirmation and apply to the filtered set
in this browser.

Ctrl/Cmd+K searches the system on the overview and opens route search inside
a request. Use **Find route** to filter by HTTP, GraphQL or unknown address.
Short trees and explicitly selected callback paths start fitted. Longer requests
open in **Branch**, showing the path to the selected step and its direct calls. The
entry also shows the handler’s first calls. **All steps** restores the whole
loaded tree while retaining the selection and manual zoom. The fit icon
(**Fit flow**) frames all loaded steps. Click the percentage to reset zoom.

In longer requests, click the step counter to search by step number, method or
file. Use **Calls** to choose a direct child at a fork. The numbers follow
source traversal, so consecutive steps can belong to different branches.
Up and Down move through the list. Home and End go to its first and last
loaded steps. For more than 320 steps, load another batch from step search
or below the code. On small screens **Map** and **Steps** switch views.
Select an arrow to inspect a call or a step
to see its source. The explorer follows supported static calls. An inferred
ORM operation does not confirm a database change. Keep the generated folder private since it includes code excerpts.

`atlas_find_flow` includes the same steps under `request` alongside the existing
`flow` graph. The graph can include structural context such as DTOs.

Open **What to check in this request** and select a step to see why Atlas
stopped following a method. It shows the call site and, when known, the
package import, type declaration or missing implementation location.
A scoped Nest provider can connect a constructor dependency to an implementation
through `useClass`, `useExisting` or a statically resolvable `useFactory`.
The inspector shows the registration file and line. Atlas never executes a
factory. Conditional returns and competing registrations stay unresolved.
An abstract signature alone does not establish a call to an implementation.

In the request data, `step.binding` identifies the registration and
`step.gap.kind` distinguishes external dependencies, type declarations,
abstract methods, missing previews and unresolved calls. The existing
`missing_source` warning remains available for consumers of the API.
An inferred Sequelize or TypeORM read or write retains the call site
and the edge to the table. Verify these operations against runtime evidence.

When multiple Nest applications share an address, use the application filter
or pick the result by its bootstrap file. An exact address with several matches
requires an explicit choice. The MCP tool returns `candidates` in that case.
Retry with the candidate's ID as `query`, or pass its `appId` with the original
address. Controllers without a known application remain searchable. Their
paths are marked partial when other applications have been identified.

#### Direct connections

In **Overview → Object connections**, each cell represents an object. Its number
counts direct edges in the complete snapshot, including structural links.
Parallel edges count separately. A self-loop counts once in the total and
once in each direction. The dot marks a direct neighbour of your selection.
The side panel breaks the value down by relation type. Choose **List** to
see names and counts together. Color ranges reflect the current page.

Use Ctrl/Cmd+K to filter by name, file or ID. Enter focuses the selected
cell. Arrow keys move the selection. Page Up and Page Down change pages.
Filter by project, type or direction, then use **Show on map** to follow the
links or **Change impact** to explore possible effects. Your selection is
part of the URL. Keep snapshot links private.

#### Path and trace

Open **Path A–B** in the system overview. Choose endpoints by ID, name, file or
project. To pick two objects on the map, select an object, use **Start here**,
move to another object with **Center here**, then select **Find path**. The
map keeps the original arrow direction even when traversed backwards. Pick
an edge to inspect its evidence. **Trace** explores static branches
from one object. A branch can cross a queue or port. A delivery or database
change needs separate runtime evidence.

The MCP tool `atlas_find_path` takes exact `from` and `to` IDs, optional
`direction` (`outgoing`, `incoming`, `both`), `categories` (`calls`, `events`,
`data`, `external`, `structure`) and `maxDepth` (default 20, `null` for unlimited).
It returns `path.nodes`, `path.edges`, traversal flags in `reversed` and one
status from `found`, `same`, `missing`, `unreachable` or `limit`.

#### Database diagram

In the system overview choose **Data**. Use the table picker to search all
tables by physical name, model or column. Filter by project, source and schema.
Select a relationship to see the two tables, key columns and direction. Use
**Columns** for all columns, **Keys** for constraints and indexes, or **Code**
for read/write sites and their evidence. **Who reads and changes this data** opens
the same panel. Counts use distinct request IDs per access type. Expand
**More steps** to inspect repeat accesses from the same request. Selecting
a request opens the corresponding ORM call in its flow. Browser Back
restores the selected table and filter. The table ID includes the owning
project, so queries against namesakes in other projects stay separate.
Direct code references can exist without a traceable request. An empty
list does not establish that the table is unused.
**All objects** keeps the full catalog available, including models and migrations.

The diagram is based on declarations in the scan. It distinguishes ORM
associations and incomplete references from mapped keys. The live database
and the application of migrations are outside this check.

#### Migration history and ClickHouse

In **Data → Migrations**, search by file, table, column or index. Narrow the
list by project and use **With deletions** to find destructive operations during
application. The list sorts by file path. The two directions show operations
in source order with line numbers. **Rollback** reports what Atlas found in that
file. An empty section, a missing section and an unrecognized command are
distinct. A detected rollback does not guarantee data recovery. No commands
are run. To narrow history to one physical table use **Table history**
in the diagram. Browser Back restores the previous selection and filters.

Atlas recognizes SQL files in migration and DDL directories, common
`-- migrate:up` / `-- migrate:down` and Goose markers, separate `.down.sql`
files, literal driver calls, SQL templates and common Sequelize methods.
Dynamic SQL, helper calls and conditional execution can leave gaps. The
snapshot does not reconstruct the current database from these declarations.

Open **Data → ClickHouse** to follow a materialized view from a source to
its destination. The panel identifies whose engine, partition, primary key,
sort key and TTL are shown. Only explicit clauses are displayed. References
outside the project remain visible by name. Select **Show on diagram** to open a
declared table. A view with its own engine can store results without a
separate `TO` target. Re-scan older projects to populate the new fields.

#### Infrastructure and schedules

In **system.html → Infrastructure** choose a project and an environment.
**Unbound** shows objects whose environment could not be determined.
The filter stays in effect when switching projects. A missing environment
has no resources until you change the filter.

- **Topology** follows one declared Ingress → Service → workload → container
  path. Each numbered step explains its role. Follow a step to its file or
  map and choose **Back to resource** to return to that step. The path reflects
  configuration files. Live cluster state is unknown.
  Select a card to inspect other matching resources, init containers,
  ports, probes, images and configuration. A selector can have several targets.
- **Schedules** includes NestJS decorators, Bull repeat registrations and
  Kubernetes CronJobs. Filter by kind or configuration state. For supported
  expressions Atlas shows a short explanation alongside the original schedule.
  Open an action to inspect the target, or its line number for the call site.
  A configured schedule cannot establish actual execution or success.
- **Build & CI** shows workflow jobs, explicit prerequisites, build stages,
  base images, build and publish relationships and deployment commands.
- **Configuration** links variable names, ConfigMap and Secret keys to consumers.
  The panel omits values. Access from code does not prove a deployment binding.
- **Compare** compares two environments by project, resource type, name
  and owner where available. Use **Differences only** to hide identical
  summaries, then open either side for details. Differences refer to the
  fields and links captured in this scan. Template expansion, live cluster
  state, actual traffic, CI results and secret value comparisons are outside
  the scope of this view.

Re-scan older projects for these details. Browser Back restores the selected
resource and filters. **API & events → Schedules** opens the same schedule list.

#### Asynchronous messages

Open a topic or queue in **API & events**. Choose an enqueue job when available
and inspect the sender, channel and receiving method. If there are several
receivers, pick one explicitly. The viewer distinguishes a missing receiver
and a conditional registration. Select the evidence line to inspect the
source or **Receiver actions** to trace downstream effects. A subscription
does not prove delivery.

#### Architecture risks

Open `system.html#tab=quality` for a severity-ordered list. Scope it to a
project, rule or severity and search for a file or an object. Each finding
shows the rule, the referenced object, the static evidence and a suggested
check. Jump to the call site when available, inspect impact or save a finding.
For a circular import, follow the numbered files back to the initial file.
Atlas checks each import against the same project's graph before showing the
chain. Choose **Back to risk** to return to the finding with the filters intact.
For an individual object, the inspector separates direct findings from those
on other objects in the same project and file. Missing or ambiguous references
stay unassigned. A missing test import does not prove the absence of tests.

#### Request explorer appearance

Open **Appearance** (the palette button beside search) to preview a palette and
corner style. **Apply** saves the choice for this project in the current
browser when storage is available. Escape discards the preview. **Reset**
followed by **Apply** restores the folder defaults.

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

### `atlas workspace compare`

Pass two local workspace output directories to inspect how the same client
calls resolve after changing service bindings. Both directories must contain
a workspace `graph.json`. The command reads the reports without rescanning.

```bash
atlas workspace compare .atlas .atlas/review
atlas workspace compare .atlas .atlas/review --json
```

Results include the environment, counts and changed calls. Edges are matched
by graph ID. A renamed call can appear as a removal and an addition. Keep the
output local because it includes source paths, client names and operations.

### `atlas workspace check`

Preview the repositories in a [version 1 workspace file](https://github.com/Digital-Threads/atlas/blob/v0.5.1/docs/roadmap/WORKSPACE.md#пример-состава).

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

The system overview is the workspace entry point. Select **Service connections**
to inspect the caller, contract and implementation. Follow **Open flow**
to see source evidence. Use **Connections & impact** and **Change impact** for
reverse dependencies. Bookmarks and recent objects stay in the browser.

The output lives beside the manifest under `.atlas/workspaces/<id>`. A custom
`--output` is relative to the manifest. Use either `--workspace` or `--path`.
Atlas scopes member IDs as `project::local-id`. Use explicit bindings for
HTTP hosts, GraphQL endpoints and unary gRPC clients. The [workspace guide](https://github.com/Digital-Threads/atlas/blob/v0.5.1/docs/roadmap/WORKSPACE.md#что-распознаётся-сейчас)
covers GraphQL operations, ts-rest contracts, Kafka and NATS subscriptions,
Bull jobs and outbox writers. Select an outbox link to follow each configured
consumer group. A write to a store does not confirm delivery.

An HTTP or GraphQL binding can also identify a base address by its source.
Use `client: "env:ORDERS_URL"` for a direct environment lookup or
`client: "config:orders.origin"` for a Nest ConfigService key. For example,
a client reading `config.get("orders.origin")` and posting to `/pages` can match
`POST /pages` in the application chosen by `target`. Specify the correct
`environment`, `from`, `protocol` and `target` in the binding. The config key
and variable name are separate identifiers. Atlas never reads their runtime
values to infer the destination. A dynamic path or multiple handlers leave
the link unconfirmed.

If a configured HTTP address already contains a path, set `basePath` on
the binding, for example `basePath: /v1/events/ready`. Atlas appends any
literal suffix from the call before applying a gateway rewrite. This lets
you distinguish a complete callback URL from a second call that adds an
extra segment. Only supply a path verified for that environment. Neither
a host nor a query string belongs in this field.

On the service map, select an HTTP call to see the caller, any supported
local fetch wrapper and the receiver. **Back to connection** returns to that exact
call. For supported Payload collections, Atlas shows the shared REST entry,
registration and schema separately. They do not establish a controller call.

For channels, a subscriber can specify its own `transport`, `environment`,
`cluster` or `prefix`. If present these must match the publishing channel.
Each group counts once regardless of its replica count. For a Kafka topic
built from a prefix helper plus a literal suffix, set `prefixVariable` to
the environment key and `prefix` to the prefix for this environment.
Use the suffix for `topic`. Both declarations must trace to the same key
and suffix. An identical topic label alone cannot link services.

If a gRPC client imports a generated service name from a file excluded by
the project's root `.gitignore`, opt in per workspace member. For example,
add `grpcDeclarations: [src/gen/catalog.ts]` to the project that imports
`CATALOG_SERVICE_NAME`. This reads only literal exported `*_SERVICE_NAME`
constants for gRPC resolution. It does not index the generated file, include
its body in the report or scan adjacent files. List exact project-relative
paths. CLI exclusions, dependency folders and symlinks remain excluded.
[See the workspace example](https://github.com/Digital-Threads/atlas/blob/v0.5.1/docs/roadmap/WORKSPACE.md#сгенерированные-имена-grpc-сервисов).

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
In **API & events**, choose a gRPC contract and select a response field. The same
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

Open **Checks** for static links and a separate manual checklist. `tests`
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
    flow.html                    Overview or request explorer with a route link
    flow-data.js                 Request and background handler steps with evidence
    catalog-data.js              Objects and reverse relationships
    catalog-fast.js              Compressed copy for large catalogs
    method-data.js               Single-project method excerpts and fallback
    method-data.<id>.js          Workspace excerpts loaded on demand per project
    theme.local.css              Preserved local overrides
    flow.js, flow.css            Compiled UI and styles
    theme.css                    Design tokens
    graph.json                   Raw typed architecture graph
```

Keep the viewer directory together. The viewer reads the compressed catalog
when available and falls back to the regular copy if decompression fails or is
unavailable in the browser. Both contain private project information.

The viewer works without a cloud backend. Deterministic scenes cover the system map,
request and asynchronous flows, complete data catalog and focused table ERD,
migrations, scheduled jobs, source files, risks, deployment, runtime topology,
environment comparison, and configuration contracts.

Use **Map** to explore neighbouring services or objects. Select a link
to inspect its direction and evidence. **Path A–B** shows a chain between two
endpoints. **Trace** expands a selected branch and reports cycles
and limits. If a diagram cannot render, the text controls and code remain
available. All scripts are local and the viewer works without dynamic code
evaluation.

In **Source → File tree**, browse folders or search by path. Select a
file to see declarations and methods, direct calls, upstream entry points, and
imports in each direction. Click a caller to open the call site. An import
can exist without a call. For conditional or parallel work, use **Choose branch** or the path icon in the request map to inspect a specific call site.
These controls describe alternatives found in the source. They do not predict
which condition will hold at runtime.

Browser Back restores the chosen code view, results page and selection in the
same snapshot. Saved scroll positions live in browser history and are ignored
when the revision changes. To compare RPC destinations across environments,
scan each manifest into a separate output and open the corresponding overview.
Compare the installed contract version with the source version at the RPC step.
Each overview reflects a single scanned environment.

The [design prototype](https://github.com/Digital-Threads/atlas/blob/v0.5.1/docs/design/atlas-viewer-prototype.html) is a historical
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
[`docs/PRD-COMPLIANCE.md`](https://github.com/Digital-Threads/atlas/blob/v0.5.1/docs/PRD-COMPLIANCE.md).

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
