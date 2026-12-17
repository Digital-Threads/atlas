[Русский](PRODUCT.md)

# Explore a NestJS application with Atlas

Atlas reads local source code and configuration. It creates a snapshot you can explore offline. Use it to find an entry point, see the methods and data it may reach, and decide which code to check before a change.

## Open a snapshot

Use Node.js 22.13 or newer. Add `.atlas/` to your Git exclusions. From the project root, run

```bash
npx --yes @dthreads/atlas@latest scan
npx --yes @dthreads/atlas@latest open
```

If the browser does not open, run `npx --yes @dthreads/atlas@latest serve` and open the local URL printed in the terminal. Stop it with Ctrl+C.

To use the shorter `atlas` commands below, run `npm install --global @dthreads/atlas`. Check the installed version with `atlas --version`. The [sample walkthrough](../README.md#try-the-example-above) uses npm 0.5.2. Newer gRPC checks are marked below.

For related repositories, run `atlas scan` from their common parent and select the roots to include. Use `atlas scan --all` to include every discovered root. Run `atlas open` in the same directory. The Overview shows which projects and entry points were found. A folder with no detected HTTP routes may still contain a worker, library or schema.

Choose **EN** or **RU** in the header to switch languages. Atlas remembers your choice in this browser when storage is available. A link such as `index.html?lang=en` overrides it. Source text, filenames, identifiers and project data retain their original language.

The report contains source excerpts. Keep the output directory private. Rerun the scan after source changes and reload the report.

![Overview with task buttons and a request from the sample application](guide/overview-en.png)

## What to search for

Try an example from the selected project under the task buttons, or press Ctrl/Cmd+K in Overview. Search for `users` and select **Modules** to find the module that registers a matching handler. With multiple services, try a project name and feature name separated by a space.

Paste `PATCH /api/users/42` to find `PATCH /api/users/:id`. Simple path parameters are supported. Check the method, project and file before choosing among matches. This lookup cannot establish how the application routes a live request. The viewer strips the host, query and fragment of a pasted HTTP URL. Use sample path values because searches are stored in the page URL.

## Start with a feature

1. Open **Overview → Explore a module**. In **Modules**, select a project and search for a name, class or route. In the sample, `UsersController` belongs to **AppModule**. The list counts declared NestJS modules. A reference to an external module appears in dependencies.
2. In **Entry points**, choose HTTP, GraphQL, gRPC, schedules or messages. Search within the module by route, controller or method. Imported modules keep their own entry points.
3. **Members** shows the controllers and providers registered here. **Dependencies** shows imports, exports and modules that import this one. **Scan limits** gives the source location and reason for each registration that needs verification.
4. Open an HTTP request. Check the controller and method guards, expand **Application settings** and follow the calls. **How the method ends** links return and throw statements to source lines. Filters and interceptors can change the final response. For a scheduled task or message, inspect the trigger or open its handler.
5. In **Data and calls**, choose a resource, then a handler. The trace follows one path to that call site. The list of related tests shows references in source. Atlas does not run tests.
6. Choose **Back to module** to return to your filtered entry points. **Change impact** helps identify affected callers and tests.

![Searching for users finds AppModule and a write to User from POST /api/users](guide/module-en.png)

## Follow a request to its data

For the sample application, open **Overview → Follow a request** and choose `POST /api/users`. Follow `UsersController.create` to `UsersService.create`. Select the possible write to `User` and inspect the ORM call in `src/users.service.ts`.

![The sample request at the inferred database write, with the matching source line](guide/request-en.png)

At step 6, **Open table User → Read** lists seven routes. Why does `DELETE /api/users/:id` appear there? In this sample, `removeUser` calls `findAll`, which runs `findMany`. Check the implementation before inferring behavior from the HTTP verb.

- **Branch** keeps the current ancestry and nearby calls visible. **All steps** includes the other loaded branches. **Fit all** frames the loaded tree. On short paths the control is called **Fit flow**. Load the next batch when more steps are available.
- When the graph is too small to read, choose a row under **Key steps** to zoom to its location. Use **Fit all** to return with that step selected. The last step shown can belong to a different branch.
- If the next call is unresolved, select the warning. The panel shows the expression, source line and what to check. Optional calls depend on the object or method being present.
- Each step number identifies a position in the source traversal. Siblings may be alternatives, parallel calls or independent actions.
- **Branches outside the main path** lists calls inside callbacks and error handlers. Select one to follow that specific path from the entry point. The adjacent line button opens the source. Use **Back to main path** to return.
- The result type describes the handler's contract. A possible write describes an operation in the source. A successful HTTP response and a committed database transaction each require runtime evidence.

## Check a write or a service boundary

In **Data and calls**, expand a table and choose an entry point. **Compare paths to this line** looks for other call sequences from that handler to the same operation. Choose a result to inspect its source lines. The search skips repeated visits to a method along the same path.

Open **Transaction boundaries in code** when available. Inspect the condition and any exits before the write. A wrapper may contain the actual `commit` and `rollback` calls. Atlas links to those lines when it can follow the callback parameter and transaction object. Confirm the outcome with runtime evidence.

If a method sends an HTTP request and the service map has no receiver, open **Overview → HTTP calls without a known destination**. Atlas recognized the client but could not resolve the address or request options. The count represents call sites. Several calls may reach the same service. Select a row to open the caller and check how it builds the URL. Atlas hides this section when there are no such calls.

In **Overview**, expand **Kafka publish sites** to open a call in the source. One publish site can have several subscribers. Other topics may have no known receiver. The count of publish sites can therefore differ from the count of links with a handler. Choose the project on the map, then the topic. The details show sender and receiver methods when available. Confirm delivery separately with runtime evidence.

On the map, open a service call and inspect **What to check**. Verify the caller, client key, address suffix and matching operations. A matching operation is a hint until the receiver is verified. Check the environment and use `target` for a local service or `external` for an outside API.

For a missing connection, first check that the receiver's source was scanned. Compare the server revision, installed contract and deployed address. In 0.5.2, verify the transport and package in `ClientsModule.registerAsync` manually. A local handler may be suggested even if the factory selects another package.

Save the reports in separate directories. Run `atlas workspace compare .atlas .atlas/review` with your own output paths to inspect new, removed and changed service links. Check whether the scans included the same projects before attributing a difference to the binding.

### Additional gRPC checks after 0.5.2

These controls require a report generated by the newer scanner. When Atlas flags a client registration, compare its transport and package to the listener. A factory may select different options at runtime.

Atlas can locate settings in a named `useFactory` function or the `createClientOptions()` method of a `useClass` provider. Include the file in the scan and check that the factory returns a single options object. For runtime package selection or `useExisting`, verify the provider used by the application.

To find calls affected by a gRPC address change, open **Map → Service connections** and search for the key, for example `BOOKS_GRPC_URL`. Open a result and check **gRPC client configuration** for the application, file and line. If several apps use this client, check each deployment. The same key can point to different servers. Atlas reads the source expression without evaluating the factory or loading environment values.

Choose **Unverified → Where to start** to group calls by client or setting and the reason for the gap. **Rules outside the current selection** lists the affected rule numbers in `.atlas/links.json`. Check the selected directories before editing a rule. For a missing gRPC service name, check the named export and installed package shown in the connection details. Open a group to see the calls affected. If Atlas finds a deployment setting, the card shows its location and, when available, the candidate project's revision. Check the selected branch if the receiver has no source files or the method is missing. Atlas compares the installed `.proto` files for possible grpc-js receivers. Check imported schemas and the runtime address separately.

### Which address did the client build?

In **Overview**, select **Path mismatch**. A single case opens on the map.
Compare the final URL with the registered route, open the sender's source
and use **Back to connection**. Choose **Compare with receiver code** to
inspect the route declaration. Check any gateway rewrites. The comparison
does not add an edge to the other route. A shared client can have a
[project-wide external domain](../README.md#scan-related-projects)
even if its complete URL is only available at runtime.

### How can I confirm a service without writing YAML?

Open **Overview → Review suggested rules** when suggestions are available.
Check each call in the group against its destination and environment. In
the scan directory, run `atlas workspace setup`, enter the verified numbers,
then run `atlas scan` again. Press Enter to skip. Future scans reuse the
[local rules](../README.md#review-suggested-links-without-writing-yaml)
for the selected projects.

### Did the branch run?

Open the request summary. **From code** means a step has no exact observation
in this report. After [importing a local test](../README.md#did-one-request-reach-this-step),
**Traced from entry** identifies a chain of calls in one request. **Individual
call only** identifies a call that cannot be traced back to this entry.
Sibling branches may have run in different requests. Verify the response and
the transaction outcome separately.

For an HTTP controller, open the recording instructions in the request
summary. [Attach Atlas to your NestJS test](../README.md#trace-a-nestjs-http-test)
before starting the application. After importing the log, select
**Overview → Requests from the test run**. Two controller entries with a
single repository call might mean a cache hit. Check the condition in the
source and the test result.

## Start from a table or a background job

Choose **Inspect a table** and open **Code** for the table. Direct request counts separate reads and writes. **Separate branches and background jobs** lists possible accesses from callbacks, error handlers, scheduled tasks and consumers. Select a row to see its source. If a task or message has an identified handler, open its path directly from **Entry points**. A registered consumer alone cannot prove that a message was delivered.

## Choose a different question

| Question | Open |
| --- | --- |
| Which requests belong to a feature? | Open **Modules** and search for a route, class or module. |
| Which objects are related? | **Path A–B**. Check edge directions. Shared dependencies alone cannot establish a call. |
| Where do I find the code? | **Source**. Search by class, method, ID or filename. |
| Which handlers receive an event? | **API & events**. Inspect the topic, subscriptions and matching evidence. |
| What uses a table? | **Data**. Choose the table and inspect reads, writes and callers. |
| Does another service handle this call? | **Map**. Check the destination, protocol and binding. When the destination cannot be resolved, inspect the [workspace configuration](roadmap/WORKSPACE.md). |
| What should I verify before editing? | **Change impact** on an object and **Quality** for review findings. |

Missing bindings, unsupported frameworks, unavailable source and runtime choices can all shorten a path. Inspect the last known call and its source. Use logs or distributed traces to establish what actually ran for a specific request.
