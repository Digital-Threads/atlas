import type { GraphEdge, GraphNode, SourceLocation, WorkspaceLink, WorkspaceSnapshot } from "../core/types.js";
import type { GraphBuilder } from "../core/graph.js";
import type { WorkspaceCache } from "./cache.js";
import type { ClientSchemas } from "./installed.js";
import type { WorkspaceCheck } from "./check.js";

type Target = { client: string } & (
  { protocol: "grpc"; service: string; rpc: string; unknownService?: boolean } |
  { protocol: "http"; verb: string; path: string; dynamic?: boolean; configuredRoot?:boolean; graphql?: { type?:string; field?:string } }
);

export function belongs(node: GraphNode, app: string, project: WorkspaceCheck["projects"][number]) {
  const names = node.metadata?.bindingApps ?? node.metadata?.apps;
  if (Array.isArray(names)) return names.length === 1 && names[0] === app;
  const folder = node.file?.match(/^[^/]+\/(?:apps|services)\/([^/]+)\//)?.[1];
  if (folder) return folder === app;
  return project.applications.length === 1 && project.applications[0] === app;
}

function routeMatches(template: unknown, path: string) {
  if (typeof template !== "string") return false;
  const parts = template.split("/");
  const actual = path.split("/");
  return actual.length === parts.length && parts.every((p, index) =>
    p === actual[index] || (/^:\w+$/.test(p) && !!actual[index]));
}

// A shared name alone is insufficient. Require an explicit, environment-specific
// client binding and exactly one compatible operation in the selected application.
export function resolveLinks(builder: GraphBuilder, check: WorkspaceCheck, locks: Map<string, Record<string, { version?: string }>>, packages: WorkspaceSnapshot["packages"], schemas: ClientSchemas, cache:WorkspaceCache) {
  const links: WorkspaceLink[] = [];
  const members = new Map(check.projects.map(p => [p.id, p]));
  const nodes = [...builder.nodes.values()];
  const contracts = nodes.filter(n => n.type === "rpc_contract");
  const servers = nodes.filter(n => n.metadata?.grpc);
  const routes = nodes.filter(n => n.type === "route");
  const schema = nodes.filter(n => n.type === "graphql_operation");
  const handlers = new Map<string, GraphNode[]>();
  for (const edge of builder.edges.values()) {
    if (edge.type !== "handles") continue;
    const methods = handlers.get(edge.from) ?? [];
    methods.push(builder.nodes.get(edge.to)!);
    handlers.set(edge.from, methods);
  }

  function match(edge: GraphEdge, target: Target, link: WorkspaceLink) {
    if (target.protocol === "grpc" && target.unknownService) return "unknown_service";
    const caller = builder.nodes.get(edge.from)!;
    const clients = check.bindings.filter(b => {
      const [project, app] = b.from.split("/");
      return project === link.source && b.client === target.client &&
        belongs(caller, app, members.get(project)!);
    });
    const graphql = target.protocol==="http" && target.graphql;
    if (graphql && clients.some(b=>b.protocol==="graphql")) {
      link.protocol="graphql";
      link.operation=graphql.type && graphql.field ? graphql.type+"."+graphql.field : "GraphQL";
      link.endpoint=target.path;
    }
    const bindings = clients.filter(b=>b.protocol===link.protocol);
    const dynamic=target.protocol==="http" && target.dynamic;
    if (bindings.length !== 1) return dynamic && !target.configuredRoot ? "dynamic_path" : "missing_binding";
    const binding = bindings[0];
    if (link.protocol==="graphql") {
      if (link.endpoint!==binding.path) return "endpoint_mismatch";
      if (link.operation==="GraphQL") return "unknown_operation";
    }
    if (binding.external) {
      link.destination = binding.external;
      link.status = "external";
      return;
    }
    if(dynamic && (!target.configuredRoot || !binding.basePath)) return "dynamic_path";
    const [project, app] = binding.target!.split("/");
    link.destination = project;
    if (project===link.source) link.applications={from:binding.from.split("/")[1],to:app};
    const member = members.get(project)!;
    let candidates: GraphNode[];
    if (target.protocol === "grpc") {
      const matches = (node:GraphNode) => node.metadata?.service === target.service &&
        String(node.metadata.rpc).replace(/^./, c => c.toLowerCase()) === target.rpc.replace(/^./, c => c.toLowerCase()) &&
        binding.contract === node.label.slice(0, node.label.lastIndexOf("."));
      const definitions = contracts.filter(node =>
        (!binding.definitions || node.metadata?.projectId === binding.definitions) && matches(node));
      const local = schemas.get(link.source+"/"+binding.definitions);
      const actual = local?.operations.filter(matches) ?? [];
      if (definitions.length > 1 || actual.length > 1) {
        link.status = "ambiguous";
        link.candidates = definitions.map(n=>n.id);
        return "multiple_contracts";
      }
      const definition = definitions[0];
      const operation = actual[0];
      const client = operation?.sourceLocation && local ? {...operation.sourceLocation,version:local.version} : undefined;
      if (!definition?.sourceLocation) {
        if (client) {
          // The client still references an older RPC. Keep the declaration as evidence only.
          const id=link.source+"::installed:"+operation.id;
          builder.addNode({...operation,id,metadata:{...operation.metadata,projectId:link.source,installed:true}});
          link.operation=operation.label;
          link.contract={id,...client,version:members.get(binding.definitions!)?.version,client,packageVersion:client.version,comparison:"client_only"};
        }
        return "missing_contract";
      }
      const owner = members.get(String(definition.metadata?.projectId))!;
      const locked = locks.get(link.source)?.["node_modules/" + definition.metadata?.packageName]?.version;
      const installed = typeof locked==="string" && /^[\w.+-]+$/.test(locked) ? locked : undefined;
      const dependencies = packages.filter(p => p.provider === owner.id && (p.consumer === link.source || p.consumer === project));
      const declared = dependencies.find(p=>p.consumer===link.source);
      const compared = definition.metadata?.signature && operation?.metadata?.signature;
      const comparison = compared ? definition.metadata?.signature===operation.metadata?.signature ? "identical" : "different" : "unknown";
      link.contract = { id: definition.id, ...definition.sourceLocation, version: owner.version, installed,
        packageVersion:local?.version,client,comparison };
      link.operation = definition.label;
      if (dependencies.some(p=>p.status==="conflict") || (local && (installed && installed!==local.version ||
          declared && /^\d+\.\d+\.\d+$/.test(declared.requested) && declared.requested!==local.version))) return "installed_conflict";
      if (local?.files.has(definition.sourceLocation.file) && !operation) return "missing_client_operation";
      if (comparison==="different") return "schema_changed";
      const receiver=dependencies.find(p=>p.consumer===project);
      if (receiver?.status==="mismatch") return "version_mismatch";
      if (receiver?.status==="unknown") return "unknown_version";
      if (!local && declared?.status==="unknown") return "unknown_version";
      if (comparison!=="identical" && (declared?.status==="mismatch" ||
          (owner.version && (local?.version ?? installed) && owner.version!==(local?.version ?? installed)))) return "version_mismatch";
      candidates = servers.filter(n => {
        const grpc = n.metadata?.grpc as { service: string; rpc: string };
        return n.metadata?.projectId === project && belongs(n, app, member) &&
          grpc.service === target.service && grpc.rpc === definition.metadata?.rpc;
      });
    } else if (link.protocol==="graphql" && target.graphql) {
      const {type,field}=target.graphql;
      const entries=schema.filter(n=>n.metadata?.projectId===project && n.metadata.operation===type &&
        n.metadata.field===field && (n.metadata.app as {localName?:string})?.localName===app);
      if (entries.length===1) link.entry=entries[0].id;
      candidates=entries.flatMap(entry=>handlers.get(entry.id) ?? []);
    } else {
      let path = target.path;
      if(binding.basePath) {
        const suffix=target.configuredRoot ? "" : target.path;
        path=(binding.basePath==="/" && suffix ? "" : binding.basePath)+suffix;
        link.addressPath={base:binding.basePath,suffix,path};
        link.operation=target.verb+" "+path;
      }
      if (binding.rewrite) {
        const {from,to} = binding.rewrite;
        if (from !== "/" && path !== from && !path.startsWith(from + "/")) return "prefix_mismatch";
        const suffix = from === "/" ? path : path.slice(from.length);
        path = ((to === "/" ? "" : to) + suffix) || "/";
        link.rewrite = { from,to,path };
      }
      const entries = routes.filter(n => {
        const m = n.metadata!;
        const scope = m.app as { localName?: string; bindingName?: string; prefixUnknown?: boolean };
        return m.projectId === project && (scope?.bindingName ?? scope?.localName) === app && !scope.prefixUnknown &&
          !m.unknownConstraint && !(m.versions as string[] | undefined)?.length &&
          (!(m.hosts as string[] | undefined)?.length || (m.hosts as string[]).includes(target.client)) &&
          m.httpMethod === target.verb && routeMatches(m.path, path);
      });
      if(!entries.length && app==="main" && target.verb==="GET" && member.available) {
        const root=builder.nodes.get(project+"::project:root");
        const collections=root?.metadata?.collections as NonNullable<WorkspaceLink["collection"]>[] | undefined;
        const matching=collections?.filter(c=>path==="/api/"+c.slug);
        if(matching?.length===1) {
          const {slug,route,registration,schema}=matching[0];
          const qualify=(site:SourceLocation)=>({...site,file:project+"/"+site.file});
          link.collection={slug,route:qualify(route),registration:qualify(registration),schema:qualify(schema)};
          return "collection_registration";
        }
      }
      if (entries.length===1) link.entry=entries[0].id;
      candidates=entries.flatMap(r=>handlers.get(r.id) ?? []);
      if (entries.length>1 && candidates.length<=1) {
        link.status="ambiguous";
        link.candidates=entries.map(r=>r.id).sort();
        return "multiple_routes";
      }
    }
    if (!member.available) return "missing_project";
    if (!candidates.length) return "missing_handler";
    if (candidates.length > 1) {
      link.status = "ambiguous";
      link.candidates = candidates.map(n=>n.id).sort();
      return "multiple_handlers";
    }
    const handler = candidates[0];
    if (!handler.sourceLocation) return "missing_source";
    link.handler = handler.id;
    if (target.protocol==="grpc") link.handlerDeclaration=handler.metadata?.serviceDeclaration as WorkspaceLink["handlerDeclaration"];
    link.server = { ...handler.sourceLocation,
      startLine: Number(handler.metadata?.implementationLine ?? handler.sourceLocation.startLine) };
    link.status = "linked";
  }

  for (const edge of [...builder.edges.values()]) {
    const target = edge.metadata?.destination as Target | undefined;
    const site = (edge.metadata?.callSites as SourceLocation[] | undefined)?.[0];
    if (edge.type !== "connects_to" || !target || !site) continue;
    const link: WorkspaceLink = {
      id: edge.id, caller: edge.from, source: String(builder.nodes.get(edge.from)!.metadata?.projectId),
      serviceDeclaration:edge.metadata?.serviceDeclaration as WorkspaceLink["serviceDeclaration"],
      transportMethod:edge.metadata?.transportMethod as string|undefined,
      transportSite:edge.metadata?.transportSite as SourceLocation|undefined,
      configuration:edge.metadata?.configuration as WorkspaceLink["configuration"],
      client: target.client, protocol: target.protocol, status: "unresolved",
      operation: target.protocol === "http" ? target.verb + " " + target.path : target.service + "." + target.rpc,
      site: { file: site.file, startLine: site.startLine, endLine: site.endLine },
    };
    const saved=cache.take(link);
    if (saved) Object.assign(link,saved);
    else link.reason = match(edge, target, link);
    // Hints depend on *all* current projects. Recompute even on a binding
    // cache hit. They must never populate handler, candidates or graph edges.
    if (link.status!=="linked" && link.status!=="external") {
      const caller=builder.nodes.get(edge.from)!;
      const owner=members.get(link.source)!;
      const from=owner.applications.filter(a=>belongs(caller,a,owner)).map(a=>owner.id+"/"+a);
      const configured=check.bindings.filter(b=>b.from.split("/")[0]===link.source &&
        b.client===link.client && (b.protocol===link.protocol || (target.protocol==="http" && target.graphql && b.protocol==="graphql"))).map(b=>b.from);
      const path=link.rewrite?.path ?? link.addressPath?.path;
      const graphql=target.protocol==="http" && target.graphql;
      const possible=target.protocol==="grpc" ? target.unknownService ? [] : servers.filter(n=>{
        const g=n.metadata!.grpc as {service:string;rpc:string};
        return g.service===target.service && g.rpc.replace(/^./,c=>c.toLowerCase())===target.rpc.replace(/^./,c=>c.toLowerCase());
      }) : graphql ? !graphql.field || !graphql.type ? [] :
        schema.filter(n=>n.metadata?.operation===graphql.type && n.metadata?.field===graphql.field) :
        !path && target.dynamic ? [] : routes.filter(n=>n.metadata?.httpMethod===target.verb && routeMatches(n.metadata.path,path ?? target.path));
      link.review={from,configured:[...new Set(configured)].sort(),
        possibleEntries:possible.map(n=>n.id).sort(),
        operation:graphql && graphql.field && graphql.type ? graphql.type+"."+graphql.field : undefined,
        dynamic:target.protocol==="http" && target.dynamic && !target.configuredRoot || undefined,
        suffix:target.protocol==="http" && link.configuration && !target.dynamic ? target.path :
          target.protocol==="http" && target.configuredRoot ? "" : undefined};
    }
    links.push(link);
    edge.metadata = { ...edge.metadata, workspaceLink: link };
    if (link.contract) {
      const sites=edge.metadata.callSites as (SourceLocation & {responseReads?:{field:string;line:number}[]})[];
      builder.addEdge({from:link.caller,to:link.contract.id,type:"references",label:"contract#"+edge.id,source:"config",
        metadata:{rpc:{...link.contract,operation:link.operation,reason:link.reason,status:link.status,caller:link.caller,
          call:link.site,reads:sites.flatMap(site=>site.responseReads ?? [])}}});
    }
    if (link.handler) builder.addEdge({ from: edge.from, to: link.handler, type: "calls", label: "calls#" + edge.id,
      source: "config", metadata: { workspaceLink: link, callSites: edge.metadata.callSites, client: link.protocol } });
  }
  return links.sort((a, b) => a.id.localeCompare(b.id));
}
