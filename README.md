# Atlas

Follow a NestJS request from its controller to the service, database call or
next API. Atlas reads local code and configuration and builds an interactive
map you can open offline. You can start with a module, a route or a table
without starting the backend.

[English walkthrough](docs/PRODUCT.en.md) · [Руководство на русском](docs/PRODUCT.md) · [Multiple projects](#scan-related-projects) · [CLI reference](#commands) · [MCP](#mcp-integration) · [GitHub](https://github.com/Digital-Threads/atlas#readme)

## Try it in a NestJS project

Use Node.js 22.13 or newer. Add `.atlas/` to your Git exclusions first.
The local report includes source excerpts, paths and configuration names.
From the root of your project, run

```bash
npx --yes @dthreads/atlas@latest scan
npx --yes @dthreads/atlas@latest open
```

Start in **Overview**. Try one of the search examples from your code.

| What do you need to know? | First steps |
| --- | --- |
| Where does this feature live? | **Explore a module** → search by route or class → **Entry points**. |
| What does a request do? | **Follow a request** → pick a route → select a step to see the file and line. |
| What could break if I change this table? | **Inspect a table** → **Code** → open a reader or writer. Use **Change impact** to find callers and tests. |
| Where does a service call go? | Scan from the common parent of the projects. Open **Map → Service connections** and check the client and receiver. |

**Read the map as a set of possible paths.** A numbered step can be part of
an alternative branch. A database write in the source can still roll back.
Check the target environment before trusting an inferred service connection.
Use [runtime evidence](#optional-runtime-evidence) to verify a particular test run.

On a long request, use **Fit all** to see the whole loaded tree. When labels
would be too small, **Key steps** lists the entry, handler and landmarks.
Select one to zoom in. The last displayed step may belong to a different
branch. If Atlas cannot resolve a dynamic method or receiver, open the
warning to inspect the expression and its source line.

If the browser does not open, run `npx --yes @dthreads/atlas@latest serve`
from the same directory and visit the printed local URL. After changing
code or upgrading Atlas, repeat the scan and reload the page.

The viewer follows your browser language (Russian for `ru`, English otherwise).
Switch with **EN** or **RU** in the header. The choice is saved locally when
browser storage is available. Use `?lang=en` or `?lang=ru` before the URL
fragment to override it.

![POST /api/users reaches a possible Prisma write in UsersService.create](https://raw.githubusercontent.com/Digital-Threads/atlas/d86ad9ccc614d4d006f44521183506a5dc6ede50/docs/guide/request-en.png)

### Try the example above

To reproduce the walkthrough with the [0.5.2 release](https://www.npmjs.com/package/@dthreads/atlas/v/0.5.2),
scan the small NestJS sample from the same tag. You only need Git, Node.js
and npm. The sample uses a database stub.

```bash
git clone --depth 1 --branch v0.5.2 https://github.com/Digital-Threads/atlas.git atlas-example
cd atlas-example/tests/fixtures/nest-app
npx --yes @dthreads/atlas@0.5.2 scan
npx --yes @dthreads/atlas@0.5.2 open
```

Choose **Follow a request → POST /api/users → User**. Step 6 opens
`src/users.service.ts` at line 12. Then select **Open table User → Read** to see
the seven routes that may read the same table.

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

For repeated use, install the CLI globally. The remaining `atlas` examples
assume this installation. To use npx, replace `atlas` with
`npx --yes @dthreads/atlas@latest`. Use `atlas --version` to check your build.

```bash
npm install --global @dthreads/atlas
```

You can also run Atlas without a global installation:

```bash
npx @dthreads/atlas@latest --help
```

For local development from this repository:

```bash
git clone https://github.com/Digital-Threads/atlas.git
cd atlas
npm ci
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

Run `atlas scan` in a parent directory to choose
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
The project map shows the relative directory for nested checkouts. Search
by directory or project ID to distinguish two copies with the same name.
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

The scanner reads the root and nested `.gitignore` files. Nested rules apply
inside their directory and cannot restore a path excluded by an ancestor.
Atlas skips dependencies, common generated output and cache directories,
temporary directories, `.worktrees/`, `worktrees/`, symbolic links and its own output.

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

#### From screen to data

In a workspace with React components and supported client calls, open
**Overview → From screen to data**. Search by a component, visible label,
enum member or operation. Pick a component, then filter its requests.
Each result shows one shortest path through the client code to a call site.
Choose a possible server handler to inspect conditions, data access and
outbound calls. Use **Back to UI component** to return to the same filter.

Open **Client requests** to start with a URL, operation, client factory or
project. Each row represents one call site. Filter by client package and
possible server project. The project counts use the strongest matches per
call site. Ties across projects and alternative transports can put a site
in **Multiple projects**. Request cards retain less specific matches.
You can also filter by match quality, GraphQL adapter or missing handler. A literal segment can outrank a
wildcard. A relative server prefix in an OpenAPI definition can support a
path match. Expand **Less specific matches** to see the other candidates.

An HTTP call can go through an Apollo adapter. For supported React providers
and OpenAPI fetch factories, Atlas follows a static method and path mapping
to the adapter, an optional helper and a local GraphQL document. **Via GraphQL
adapter** includes calls with a matching GraphQL handler even when a direct
HTTP handler also exists. Check feature flags and client configuration to see
which transport is active. The server view links back to call sites and the
nearest React components on each branch.

**Where the request is defined** lists local OpenAPI 3 path entries, supported
TypeScript `paths` interfaces and root fields in GraphQL schemas. Atlas
does not fetch external references. A schema can exist without a corresponding
handler in the scan. Verify the client base URL, API version and server
registration before relying on a match.

Atlas follows JSX, TSX, local imports, named re-exports, simple TypeScript path
aliases, relative HTTP requests and GraphQL documents. It can follow a local
wrapper that renders its component argument. If a generated hook normalizes
an acronym, Atlas uses a unique local document to recover the exact GraphQL
field name. Dynamic imports, custom transports, code generation, client
configuration and callbacks can leave gaps or produce extra matches.

In the request summary, **SDK clients and message contracts** shows named
package clients and supported message publishers and subscribers. An exact
import and symbol match can lead to a possible receiver in another project.
Check the listed package requirements against lockfiles and broker configuration.
These matches do not create delivery edges. SDK calls may perform local work.

In a table’s impact view, open **Check access by entry point** and select a field to
distinguish values, filters and projections. Counts refer to distinct entry
points per group and can overlap. Use **Location in code** to see which
entry points reach a particular ORM call. **No explicit fields** keeps paths with
unknown keys available. For Sequelize, **Input from a variable** shows a local
object with a single identifiable assignment. **Result properties** shows
properties read from an awaited row, including destructured fields. Neither
group establishes that a property corresponds to a physical column.

On a read or write step, **Migrations that add rows** opens files with a
forward INSERT into that table in the same project. Select a migration to
see the named columns and any recognized ON CONFLICT DO NOTHING clause.
The migration log tells you whether a database actually ran it.

In the request summary, **Conditions, permissions and statuses** links to
branches and likely access or status checks by identifier. Select **Conditional
actions** to see which branches enclose a call and which earlier checks can
stop execution. Select a condition or call to jump to the source. **All discovered
reads and writes** shows example paths and explicit ORM keys where available.
A property can map to a different column. Runtime roles, a successful commit
and message delivery require separate evidence. **Change impact** also shows
possible client callers of the selected server entries. Atlas compares each
call against the full snapshot. If another route matches more closely,
**Weaker matches** names it. Equally good candidates stay visible together.

For a NestJS useClass provider, Atlas traces nested dependencies in its
declaring module. A conditional controller registration remains marked on
the receiving step across a service boundary. Check the module and startup
configuration before assuming the handler is active.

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

The system overview is the workspace entry point. Select **Service connections**
to inspect the caller, contract and implementation. Follow **Open flow**
to see source evidence. Use **Connections & impact** and **Change impact** for
reverse dependencies. Bookmarks and recent objects stay in the browser.

The output lives beside the manifest under `.atlas/workspaces/<id>`. A custom
`--output` is relative to the manifest. Use either `--workspace` or `--path`.
Atlas scopes member IDs as `project::local-id`. Use explicit bindings for
HTTP hosts, GraphQL endpoints and unary gRPC clients. The [workspace guide](docs/roadmap/WORKSPACE.md#что-распознаётся-сейчас)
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

When a client appends a suffix to an already complete configured route,
**Overview → Path mismatch** opens the call site and the route that matches
the base path alone. Compare the two lines and check any gateway rewrites.
Atlas never connects the mismatched call to that handler.

For a library shared by several applications, a project owner can mark
one literal HTTP domain as external across the project. Put the rule in
the workspace manifest for the selected environment.

```yaml
bindings:
  - environment: local
    from: "gateway/*"
    client: notifications.example.org
    protocol: http
    external: notifications.example.org
```

Use this only if all applications in the project treat that host as
external. An application-specific binding for the same client and
environment conflicts with this rule. Internal targets, configured keys
and other protocols require exact applications. A dynamic URL can still
have an unknown path after the domain is classified.

### Review suggested links without writing YAML

After scanning a directory of projects, open **Overview → Review suggested
rules**. Atlas groups calls to the same client. Open a call to check the
sender, the configured path and any extra path appended by the client.
An external domain can belong to your own system. A deployment file can
describe a different environment. Check both before confirming a rule.

```bash
atlas workspace setup
atlas scan --all
atlas open
```

Enter the numbers of the rules you checked, or press Enter to skip. For a
non-interactive run, use `atlas workspace setup --accept 1,3` with numbers
from the current report. Pass `--output` to setup if you scanned to a custom
directory. Use the same project selection on your next scan.

Atlas can suggest a destination when a literal URL in a supported deployment
workflow contains a path with a unique matching route. It compares paths
without reading live environment values. A literal domain in a client can
also be proposed as external. Suggestions alone never create service links.

To reuse a reviewed configuration including channels, run
`atlas workspace setup --from ./atlas.workspace.yaml` once. The project IDs
and directories must match discovery. Replacing existing rules this way
requires `--replace`. Local rules live in `.atlas/links.json` under the scan
root. Keep this file private. Discovery skips rules for projects outside your
selection. Explicit `atlas scan --workspace ...` uses the specified manifest.

### Following a request across projects

When scanning a directory, select the API, client, server and contract
projects together. Open **Overview** and pick the relevant directory if
your workspace includes multiple copies of the same application.

- Open an HTTP request to check possible React callers. Atlas recognizes
  imported ts-rest clients and shows the operation and contract source.
  When a development link points to a selected checkout, compare its
  version with the requested package version before relying on the path.
- In **Map → Service connections**, filter for automatic matches. For a NestJS
  unary gRPC call, discovery checks the client token, installed contract,
  owning application, server package and a unique local handler. The server
  may use a generated decorator or an explicit `@GrpcMethod`. For shared
  clients Atlas follows local calls back to the sending applications.
  Verify the address in each deployment. Explicit workspace bindings take
  precedence. In 0.5.2, check the client registration manually, especially
  when using `ClientsModule.registerAsync`.
- For Go, inspect literal method-qualified `net/http` registrations and
  supported router groups. Hosting, outer prefixes, dynamic routes and
  middleware may require manual verification.
- Expand **Code review suggestions** in a request summary. Each suggestion
  points to the relevant steps. Verify branch conditions and observed calls
  before changing queries, timeouts or message delivery.

#### Additional connection checks after 0.5.2

These checks require a build newer than npm 0.5.2. Rerun the scan with
that build to update an existing report.

- Atlas checks named NestJS clients declared with `ClientsModule.register`
  or `registerAsync`. It can inspect inline factories, named functions and
  `useClass` providers with a simple `createClientOptions()` method in
  scanned source. The factory must return one options object. Branches
  that choose a package at runtime and `useExisting` need manual review.
  A conflicting package or an unresolved factory blocks an automatic match
  for that registration. For shared clients, each sending application must
  register the package once with matching address keys and a supported URL
  expression. Competing or conditional handlers still require review.
- Search **Service connections** for a key such as `BOOKS_GRPC_URL`.
  **gRPC client configuration** shows the application, source file and
  line. Atlas recognizes direct environment keys and selected class-based
  `GrpcModule.register` and `registerAsync` clients. It inspects the URL
  expression without running the factory or reading environment values.
  Verify the actual server address in each environment before relying on
  a static match.
- Select **Unverified** in **Service connections** and expand **Where to
  start** to filter calls by the same key or client. For unresolved calls,
  Atlas checks matching address keys in selected Helm and Kubernetes
  values files. A short service name can suggest a project. Check the
  displayed revision and whether the checkout contains server code.
  Deployment hints alone never add a handler or a delivery edge.
- An independently registered grpc-js handler factory can be inspected
  when both packages declare the operation. Open it separately and compare
  versions. Atlas also compares the installed `.proto` files declaring
  the operation. A difference may be a comment or another service in
  that file. Equal files do not establish import or runtime compatibility.

### Message channels

For channels, a subscriber can specify its own `transport`, `environment`,
`cluster` or `prefix`. If present these must match the publishing channel.
Each group counts once regardless of its replica count. For a Kafka topic
built from a prefix helper plus a literal suffix, set `prefixVariable` to
the environment key and `prefix` to the prefix for this environment.
Use the suffix for `topic`. Both declarations must trace to the same key
and suffix. An identical topic label alone cannot link services.

When a gRPC service name is unresolved, the request view can still offer
a link to inspect a possible handler in the same project. The hint requires
matching named imports from the same module, a matching service token and
RPC method. It supports generated controller decorators and explicit Nest
`@GrpcMethod` registrations. Review links never add a call to the graph.

If a gRPC client imports a generated service name from a file excluded by
the project's root `.gitignore`, opt in per workspace member. For example,
add `grpcDeclarations: [src/gen/catalog.ts]` to the project that imports
`CATALOG_SERVICE_NAME`. For generated ESM in a locally installed dependency,
use an explicit package export such as
`grpcDeclarations: ["package:@example/rpc/catalog"]`. The subpath must resolve
to one local `.mjs` file through the package's exports. Atlas reads literal
service names and supported unary `@GrpcMethod` registration loops. It never
runs the module or includes its body in the report. Adjacent files, symlinks
and CLI exclusions stay out of scope. In a workspace manifest, bind the client explicitly
to its target and contract. A matching method does not establish
runtime delivery or wire compatibility.
[See the workspace example](docs/roadmap/WORKSPACE.md#сгенерированные-имена-grpc-сервисов).

For a versioned RPC, inspect the lockfile, installed package and checked-out
source separately. Atlas can compare operations with local scalar proto3
request and response messages. It leaves more complex changes unverified.
For declared dependencies Atlas may inspect matching relative source files
in a package under the consumer's `node_modules` (no symlinks, up to 1 MiB per file).
For root dependencies Atlas also reads text `bun.lock` versions 0 and 1.
If the package manager is unspecified and npm and Bun disagree, Atlas only
sets aside a stale npm entry when the npm root request is outdated and
the exact declared version, Bun resolution and installed package all agree.
In supported `@TsRestHandler` routes, Atlas follows the inline implementation
returned by `tsRestHandler` for the same contract. Conditions and nested
callbacks retain their branch markers.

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
atlas impact --id table:User --all-entries --format markdown
atlas impact --workspace ./atlas.workspace.yaml --id 'catalog::method:PageController.list' --project gateway
```

Use an exact ID from the inspector. The default output is JSON.
With `--all-entries`, Atlas follows the known graph without a depth or path
sample limit and keeps one example per reachable entry and impact type.
This is the default view for modules and tables in **Change impact**.
Choose a server project or search for one entry to narrow the callers,
paths, related checks and Markdown export. Expand **Possible calls from the UI**
to compare client code with matching operations. A match does not prove which
transport a running app uses.

For tables, compare reads and writes with possible producers of messages
and jobs. Counts can overlap. **Tables that reference a record** shows
declared foreign keys. Identifying the consumers of one stored record
requires its key and the actual data.

Without `--all-entries`, the CLI options
`--depth` (1–32, default 12) and `--limit` (1–1000, default 200) bound traversal.
`--project` filters consumers and preserves intermediate cross-project steps.
MCP clients call `atlas_get_impact` with `id`, `project`, `depth`, `limit` and
`allEntries` fields. The result groups paths by project and access, identifies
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

On builds after 0.5.2, use `atlas serve --port 0 --open` to let the operating
system choose a free port. Atlas prints the selected URL in the terminal.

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

Static analysis has limits. Runtime-generated providers, reflection, indirect
calls, missing dependencies and different service revisions can leave gaps.
Inspect the available source locations and confidence indicators. Optional
runtime evidence can confirm observed calls alongside the static analysis.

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

### Trace a NestJS HTTP test

Scan the same checkout before running your test. Install the matching Atlas
build as a development dependency of the test project. A global CLI alone
cannot provide the import. Open a request in the viewer to see a snippet
with the controller and the first services to check.

```ts
import { attachNestRuntime } from "@dthreads/atlas"

// After creating the Nest application, before app.init() or app.listen()
const trace = await attachNestRuntime(app, {
  output: ".atlas",
  project: "orders", // workspace project ID, omit for a single project
  context: "test",
  instances: [app.get(CheckoutController), app.get(StockService)],
})
try {
  await app.init()
  await request(app.getHttpServer()).post("/checkout").send(exampleOrder)
} finally {
  await app.close()
  await trace.close()
}
```

Run `atlas merge-runtime -o .atlas` from the scan root and reopen the report.
Select **Overview → Requests from the test run**. If a handler ran twice
and a service once, check which branch skipped the service. Counts alone
cannot tell you why it was skipped.

The adapter observes the selected singletons in this Nest Express test app.
Include every intermediate service you want to follow. It requires a unique
HTTP method, registered path and handler in the scan. It skips ambiguous
calls and records no request bodies, headers or method arguments. Logs
append to `runtime.jsonl` in the report directory. For a separate run,
set `traceFile` to a fresh path and pass that file to `merge-runtime --input`.
Use a separate output directory to keep test observations out of a shared report.

### Did one request reach this step?

An aggregate count for a call does not identify the request that reached it.
To correlate a local test, start a trace at the entry and create a child
only when the corresponding method actually runs. Pass the returned span
through your test instrumentation. Use the exact IDs from the same graph.

```ts
const snapshot = graph.workspace?.revision ?? graph.project.createdAt
const request = tracer.startTrace(snapshot, {
  from: "route:POST:/checkout",
  to: "method:CheckoutController.submit",
  type: "handles",
  workspaceRevision: graph.workspace?.revision,
})

// Inside the save method, when this branch runs
const save = request.child({ type: "calls", to: "method:CheckoutController.save" })

// Inside receipt, called by save
save.child({ type: "calls", to: "method:CheckoutController.receipt" })
await tracer.flush()
```

The example uses single-project IDs. For a workspace use the qualified IDs
and the workspace revision. Supply the edge label when parallel edges have
the same endpoints. Avoid recording the same entry with the interceptor
and the explicit trace. See the [executable example](tests/fixtures/traced-project.mjs).

For an existing collector, send one JSONL record per observed transition.
In addition to the usual edge fields, provide `span: { snapshot, traceId, id, parentId? }`.
Use an opaque trace ID per request and a unique span ID per call in that trace.
Only the root omits the parent ID. The importer checks the revision and
rejects duplicate span IDs. It keeps counts per connected path in the
report. Missing parents, ambiguous call sites and unrelated requests do
not establish a path. An observed method entry cannot prove a successful
response or a database commit.

Use `atlas merge-runtime -o <report-directory> -i <trace.jsonl>` and reopen
that same report. Import a complete batch because the next import replaces
the previous batch. Expand the execution section in the request summary
and select a step to see its source.

Runtime tracing is opt-in and local. Do not commit `runtime.jsonl` when architecture
names are confidential.

## Generated files

Run the scan again with the same output path to update the current report.
Each distinct `--output` directory keeps its own snapshot until you remove it.
Keep any local rules, runtime observations and theme changes you need before
removing an old snapshot. Atlas does not delete your other output directories.

If a local scan was interrupted, repeat the same command. Atlas can recover
a lock when the operating system confirms that its owner has exited. A live
owner, a different host or an unverifiable lock requires a separate check.
Avoid deleting a lock while another writer could be active.

For a workspace, open the top-level viewer in the workspace output directory.
Builds after 0.5.2 store incremental data in `members/` without generating a
second viewer and report for every project. Old copies from previous versions
may still be present. Only the combined viewer is kept up to date.

On file systems that allow hard links, `graph.json` and `viewer/graph.json`
share the same data on disk. Treat both paths as read-only. Changing the
contents of one also changes the other. Atlas replaces the files on export.
If linking is unavailable, Atlas copies the graph so the viewer still works
when moved on its own.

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

The test suite removes temporary projects and installations when their
process exits. After a hard kill, a later run from the same checkout
can reclaim marked directories once the owner process is gone. Build and
browser artifacts in `outputs/` use fixed paths and remain available for review.
Use `testDirectory()` from `tests/temp.mjs` for new fixtures. For a one-off
CLI check, the following command keeps the report only for the duration
of the command (Bash).

```bash
node tests/with-test-dir.mjs bash -c 'node dist/cli/index.js scan --path tests/fixtures/nest-app --output "$ATLAS_TEST_DIR/report"'
```

The tests scan a representative NestJS fixture, validate route-to-database,
publisher-to-consumer, DI-token, CQRS, runtime, migration, schedule, path, and delivery flows, exercise all 20 MCP
tools, verify architecture and deployment risks, and check that synthetic test
values are absent from the generated configuration summaries and logs. The performance suite generates 1,000 TypeScript
files, 100 controllers, 300 services, and 1,000 routes; it also checks warm-scan
reuse, indexed graph and path queries, viewport culling, and bounded animation.

The original 0.1 MVP requirements and their automated evidence are listed in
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
