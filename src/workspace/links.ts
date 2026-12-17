import { automaticGrpc, indexGrpcClients } from "./automatic-grpc.js";
import type { GrpcConstant, GraphEdge, GraphNode, SourceLocation, WorkspaceLink, WorkspaceSnapshot } from "../core/types.js";
import type { GraphBuilder } from "../core/graph.js";
import type { WorkspaceCache } from "./cache.js";
import type { ClientSchemas } from "./installed.js";
import type { WorkspaceCheck } from "./check.js";

type Target = { client: string } & (
  { protocol: "grpc"; factory?:string; service: string; rpc: string; unknownService?: boolean; importHint?:{module:string;name:string} } |
  { protocol: "http"; verb: string; path: string; dynamic?: boolean; configuredRoot?:boolean; graphql?: { type?:string; field?:string } }
);

const lowerInitial=(name:string)=>name.replace(/^./,c=>c.toLowerCase());

// A generated JS client can expose GetURL as getUrl. Only allow this
// spelling when the exact imported generator output lists the unary method.
// Keep all colliding wire names, so the caller must resolve any ambiguity.
function grpcNameMatches(rpc:string,method:string,generated:boolean) {
  if (lowerInitial(rpc)===lowerInitial(method)) return true;
  if (!generated) return false;
  const words=rpc.replace(/[A-Z]{2,}(?=[A-Z][a-z]|[0-9]|$)/g,s=>s[0]+s.slice(1).toLowerCase());
  return lowerInitial(words)===method;
}

function sharedRpcListener(node:GraphNode,app:string,contract:string) {
  const listeners=node.metadata?.grpcListeners as {pkg:string;file:string}[]|undefined;
  const pkg=contract.slice(0,contract.lastIndexOf("."));
  if (!pkg || !listeners) return false;
  const matches=listeners.filter(item=>item.pkg===pkg);
  return matches.length===1 && [`apps/${app}/src/main.ts`,`services/${app}/src/main.ts`,
    ...(app==="main"?["src/main.ts"]:[])].includes(matches[0].file);
}

export function belongs(node: GraphNode, app: string, project: WorkspaceCheck["projects"][number]) {
  const names = node.metadata?.bindingApps ?? node.metadata?.apps;
  if (Array.isArray(names)) {
    if (names.length!==1) return false;
    if (names[0]===app) return true;
    // Two bootstraps in one app can have disjoint controllers. Only accept
    // a single owner inside the exact workspace application folder.
    return typeof names[0]==="string" && names[0].startsWith(app+" · ") &&
      node.file?.match(/^[^/]+\/(?:apps|services)\/([^/]+)\//)?.[1]===app;
  }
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

// A shared name alone is insufficient. Explicit bindings have precedence.
// Discovery can additionally establish a local, inferred gRPC path.
export function resolveLinks(builder: GraphBuilder, check: WorkspaceCheck, locks: Map<string, Record<string, { version?: string }>>, packages: WorkspaceSnapshot["packages"], schemas: ClientSchemas, cache:WorkspaceCache, discovery=false) {
  const clientsByApp=indexGrpcClients(builder);
  const automatic=discovery ? automaticGrpc(builder,schemas,packages,grpcNameMatches,clientsByApp) : undefined;
  const links: WorkspaceLink[] = [];
  const members = new Map(check.projects.map(p => [p.id, p]));
  const nodes = [...builder.nodes.values()];
  const contracts = nodes.filter(n => n.type === "rpc_contract");
  const servers = nodes.filter(n => n.metadata?.grpc);
  const byImport=new Map<string,GraphNode[]>();
  const hintKey=(project:unknown,ref:{module:string;name:string},method?:string)=>
    JSON.stringify([project,ref.module,ref.name,method]);
  for(const n of nodes){
    if(n.type!=="method" || !Array.isArray(n.metadata?.grpcImports) || !n.sourceLocation)continue;
    for(const ref of n.metadata.grpcImports){
      const key=hintKey(n.metadata.projectId,ref,ref.rpc??n.name);
      const group=byImport.get(key)??[];
      if(!group.includes(n))group.push(n);
      byImport.set(key,group);
    }
  }
  const routes = nodes.filter(n => n.type === "route");
  const schema = nodes.filter(n => n.type === "graphql_operation");
  const declarations = new Map<string,number>();
  const handlers = new Map<string, GraphNode[]>();
  for (const edge of builder.edges.values()) {
    if (edge.type !== "handles") continue;
    const line=(edge.metadata?.evidence as SourceLocation|undefined)?.startLine;
    if (line) declarations.set(edge.from,line);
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
        ((app==="*" && target.protocol==="http" && b.protocol==="http" && !!b.external) ||
          belongs(caller, app, members.get(project)!));
    });
    const graphql = target.protocol==="http" && target.graphql;
    if (graphql && clients.some(b=>b.protocol==="graphql")) {
      link.protocol="graphql";
      link.operation=graphql.type && graphql.field ? graphql.type+"."+graphql.field : "GraphQL";
      link.endpoint=target.path;
    }
    let bindings = clients.filter(b=>b.protocol===link.protocol);
    if (target.protocol==="grpc" && bindings.length>1 && bindings.every(b=>b.contract && b.target)) {
      bindings=bindings.filter(b=>b.contract!.split(".").at(-1)===target.service);
    }
    const dynamic=target.protocol==="http" && target.dynamic;
    if (bindings.length !== 1) return dynamic && !target.configuredRoot ? "dynamic_path" : "missing_binding";
    const binding = bindings[0];
    if (link.protocol==="graphql") {
      if (link.endpoint!==binding.path) return "endpoint_mismatch";
      if (link.operation==="GraphQL") return "unknown_operation";
    }
    if (binding.external) {
      link.destination = binding.external;
      if (binding.from.endsWith("/*")) link.externalScope=binding.from;
      if (dynamic && !target.configuredRoot) link.dynamicPath=true;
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
      const source=edge.metadata?.serviceDeclaration as GrpcConstant|undefined;
      const generated=!!source && !!members.get(link.source)?.grpcConstants?.some(c=>
        link.source+"/"+c.file===source.file && c.name===source.name && c.startLine===source.startLine &&
        c.service===target.service && c.controller?.methods.includes(target.rpc));
      const matches = (node:GraphNode) => node.metadata?.service === target.service &&
        grpcNameMatches(String(node.metadata.rpc),target.rpc,generated) &&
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
      if (comparison==="different" || (operation && operation.metadata?.rpc!==definition.metadata?.rpc)) return "schema_changed";
      const receiver=dependencies.find(p=>p.consumer===project);
      if (receiver?.status==="mismatch") return "version_mismatch";
      if (receiver?.status==="unknown") return "unknown_version";
      if (!local && declared?.status==="unknown") return "unknown_version";
      if (comparison!=="identical" && (declared?.status==="mismatch" ||
          (owner.version && (local?.version ?? installed) && owner.version!==(local?.version ?? installed)))) return "version_mismatch";
      candidates = servers.filter(n => {
        const grpc = n.metadata?.grpc as { service: string; rpc: string };
        if (n.metadata?.projectId!==project || grpc.service!==target.service ||
            !(belongs(n,app,member) || sharedRpcListener(n,app,binding.contract!))) return false;
        if (grpc.rpc===definition.metadata?.rpc) return true;
        // A generated server may register getUrl for GetURL. Require both
        // generator declarations and the unique contract checked above.
        // A hand-written @GrpcMethod with a different spelling stays unresolved.
        const registration=n.metadata?.serviceDeclaration as GrpcConstant|undefined;
        return generated && !!registration && n.name===target.rpc && lowerInitial(grpc.rpc)===target.rpc &&
          !!member.grpcConstants?.some(c=>c.service===target.service && project+"/"+c.file===registration.file &&
            c.controller?.name===registration.name && c.controller.line===registration.startLine &&
            c.controller.methods.includes(target.rpc));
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
      const eligible = routes.filter(n => {
        const m = n.metadata!;
        const scope = m.app as { localName?: string; bindingName?: string; prefixUnknown?: boolean };
        return m.projectId === project && (scope?.bindingName ?? scope?.localName) === app && !scope.prefixUnknown &&
          !m.unknownConstraint && !(m.versions as string[] | undefined)?.length &&
          (!(m.hosts as string[] | undefined)?.length || (m.hosts as string[]).includes(target.client)) &&
          m.httpMethod === target.verb;
      });
      const entries=eligible.filter(n=>routeMatches(n.metadata?.path,path));
      // A complete configured path may already denote a route. Preserve that
      // evidence for comparison only. Never traverse the shortened address.
      if (!entries.length && member.available && link.addressPath?.suffix && !binding.rewrite) {
        const base=eligible.filter(n=>routeMatches(n.metadata?.path,binding.basePath!));
        if (base.length===1 && base[0].metadata?.path===binding.basePath) {
          const receivers=handlers.get(base[0].id);
          const receiver=receivers?.length===1 ? receivers[0] : undefined;
          if (receiver?.sourceLocation) {
            const site={...receiver.sourceLocation,startLine:declarations.get(base[0].id) ?? receiver.sourceLocation.startLine};
            link.addressConflict={entry:base[0].id,handler:receiver.id,site,
              operation:target.verb+" "+binding.basePath};
            link.status="incompatible";
            return "address_conflict";
          }
        }
      }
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
    // Hints depend on all current projects. Recompute even on a binding
    // cache hit. Only the separate contract and listener check may add a path.
    if (link.status!=="linked" && link.status!=="external") {
      const caller=builder.nodes.get(edge.from)!;
      const owner=members.get(link.source)!;
      const from=owner.applications.filter(a=>belongs(caller,a,owner)).map(a=>owner.id+"/"+a);
      const configured=check.bindings.filter(b=>b.from.split("/")[0]===link.source &&
        b.client===link.client && (b.protocol===link.protocol || (target.protocol==="http" && target.graphql && b.protocol==="graphql"))).map(b=>b.from);
      const path=link.rewrite?.path ?? link.addressPath?.path;
      const graphql=target.protocol==="http" && target.graphql;
      const hint=target.protocol==="grpc" && target.unknownService && target.importHint;
      const possible=target.protocol==="grpc" ? target.unknownService ?
        (hint && byImport.get(hintKey(link.source,hint,target.rpc)) || []) : servers.filter(n=>{
        const g=n.metadata!.grpc as {service:string;rpc:string};
        return g.service===target.service && g.rpc.replace(/^./,c=>c.toLowerCase())===target.rpc.replace(/^./,c=>c.toLowerCase());
      }) : graphql ? !graphql.field || !graphql.type ? [] :
        schema.filter(n=>n.metadata?.operation===graphql.type && n.metadata?.field===graphql.field) :
        !path && target.dynamic ? [] : routes.filter(n=>n.metadata?.httpMethod===target.verb && routeMatches(n.metadata.path,path ?? target.path));
      link.review={from,configured:[...new Set(configured)].sort(),
        possibleEntries:possible.map(n=>n.id).sort(),
        importHint:hint && possible.length ? hint.module : undefined,
        serviceImport:hint && !possible.length ? hint : undefined,
        operation:graphql && graphql.field && graphql.type ? graphql.type+"."+graphql.field : undefined,
        dynamic:target.protocol==="http" && target.dynamic && !target.configuredRoot || undefined,
        suffix:target.protocol==="http" && link.configuration && !target.dynamic ? target.path :
          target.protocol==="http" && target.configuredRoot ? "" : undefined};
      if(target.protocol==="grpc"){
        clientsByApp(link,from.map(id=>id.slice(link.source.length+1)),target.factory);
        if(hint && !target.factory && link.status==="unresolved" && !configured.length && !owner.grpcDeclarations?.length)
          automatic?.(link,hint,target.rpc,from,possible,wire=>grpcNameMatches(wire,target.rpc,true));
      }
    }
    links.push(link);
    edge.metadata = { ...edge.metadata, workspaceLink: link };
    if (link.contract) {
      const sites=edge.metadata.callSites as (SourceLocation & {responseReads?:{field:string;line:number}[]})[];
      builder.addEdge({from:link.caller,to:link.contract.id,type:"references",label:"contract#"+edge.id,source:link.automatic?"static_analysis":"config",
        metadata:{rpc:{...link.contract,operation:link.operation,reason:link.reason,status:link.status,caller:link.caller,
          call:link.site,reads:sites.flatMap(site=>site.responseReads ?? [])}}});
    }
    if (link.handler) builder.addEdge({ from: edge.from, to: link.handler, type: "calls", label: "calls#" + edge.id,
      source: link.automatic?"static_analysis":"config", metadata: { workspaceLink: link, callSites: edge.metadata.callSites, client: link.protocol } });
  }
  return links.sort((a, b) => a.id.localeCompare(b.id));
}
