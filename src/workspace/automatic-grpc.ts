import type { GraphBuilder } from "../core/graph.js";
import type { GrpcClientRegistration, GraphNode, WorkspaceLink, WorkspaceSnapshot } from "../core/types.js";
import type { ClientSchemas } from "./installed.js";

type Hint={module:string;name:string};
type Listener={pkg:string;file:string;app:string;line:number};
type Operation={node:GraphNode;version:string;locked?:string;provider:string};
const token=(service:string)=>service.replace(/([A-Z])([A-Z][a-z])/g,"$1_$2")
  .replace(/([a-z0-9])([A-Z])/g,"$1_$2").toUpperCase()+"_NAME";
const key=(project:string,namespace:string,name:string)=>JSON.stringify([project,namespace,name]);

export function indexGrpcClients(builder:GraphBuilder) {
  const registrations=new Map<string,GrpcClientRegistration[]>();
  for(const n of builder.nodes.values()){
    const records=n.metadata?.grpcClients;
    const project=n.metadata?.projectId;
    if(n.type!=="module" || typeof project!=="string" || !Array.isArray(records))continue;
    for(const record of records as GrpcClientRegistration[]){
      const k=key(project,record.app,record.factory?"class:"+record.factory:"token:"+record.client);
      const rows=registrations.get(k)??[];
      rows.push({...record,file:project+"/"+record.file});
      registrations.set(k,rows);
    }
  }
  return (link:WorkspaceLink,apps:string[],factory?:string)=>{
    const id=factory?"class:"+factory:"token:"+link.client;
    const rows=apps.map(app=>registrations.get(key(link.source,app,id))??[]);
    if(rows.some(group=>group.length))link.grpcClients=rows.flat();
    return rows;
  };
}

// Discovery only. A matching name is insufficient. Require an imported token,
// a local installed contract and one owner listening on the caller's package.
// Manual rules and explicit workspaces are resolved separately.
export function automaticGrpc(builder:GraphBuilder, schemas:ClientSchemas, packages:WorkspaceSnapshot["packages"],
  match:(wire:string,method:string,generated:boolean)=>boolean, clients:ReturnType<typeof indexGrpcClients>) {
  const byToken=new Map<string,Operation[]>();
  // Build the index before adding any service links. A resolved RPC must
  // never become evidence for another client's owning application.
  const callers=new Map<string,Set<string>>();
  const controllers=new Map<string,string>(), registered=new Set<string>(), conditional=new Set<string>();
  for(const edge of builder.edges.values()){
    if(edge.type==="calls" && !edge.metadata?.workspaceLink && !edge.metadata?.methodGap){
      const group=callers.get(edge.to)??new Set<string>();
      group.add(edge.from);
      callers.set(edge.to,group);
    }
    if(edge.type==="has_method" && builder.nodes.get(edge.from)?.type==="controller")controllers.set(edge.to,edge.from);
    if(edge.type==="contains" && builder.nodes.get(edge.from)?.type==="module")registered.add(edge.to);
    if(edge.type==="references" && edge.metadata?.conditional && edge.metadata.moduleProperty==="controllers")conditional.add(edge.to);
  }
  function sourceApplications(link:WorkspaceLink) {
    const applications=new Map<string,GraphNode>();
    const seen=new Set([link.caller]);
    let incomplete=false;
    for(const id of seen){
      const n=builder.nodes.get(id);
      if(!n?.sourceLocation || n.metadata?.projectId!==link.source || (n.type!=="method" && n.type!=="function")){
        incomplete=true;
        continue;
      }
      const apps=n.metadata?.bindingApps??n.metadata?.apps;
      if(Array.isArray(apps) && apps.length){
        for(const app of apps)applications.set(link.source+"/"+app,n);
        continue;
      }
      const incoming=callers.get(id);
      if(!incoming?.size)incomplete=true;
      else for(const parent of incoming)seen.add(parent);
    }
    return {applications,incomplete};
  }
  for (const row of packages) {
    if (row.status==="conflict" || row.status==="unknown" || !row.packageVersion) continue;
    const local=schemas.get(row.consumer+"/"+row.provider);
    if(!local || local.version!==row.packageVersion)continue;
    for (const node of local.operations) {
      if(!node.sourceLocation || !node.metadata?.namespace || !node.metadata.service)continue;
      const k=key(row.consumer,String(node.metadata.namespace),token(String(node.metadata.service)));
      const list=byToken.get(k)??[];
      list.push({node,version:local.version,locked:row.installed,provider:row.provider});
      byToken.set(k,list);
    }
  }
  const declared=new Map<string,GraphNode[]>();
  for(const node of builder.nodes.values()){
    const rpc=node.metadata?.grpc as {service:string;rpc:string}|undefined;
    if(!rpc || !node.metadata?.projectId || !node.sourceLocation)continue;
    const k=key(String(node.metadata.projectId),rpc.service,rpc.rpc.replace(/^./,c=>c.toLowerCase()));
    const group=declared.get(k)??[];
    group.push(node);
    declared.set(k,group);
  }
  // An RPC is also an entry in its own right, even when no caller was
  // selected. Keep inferred entries separate from decorator declarations.
  for(const node of builder.nodes.values()){
    const m=node.metadata;
    if(!node.sourceLocation || !m?.projectId || m.grpc || !Array.isArray(m.grpcImports) || !Array.isArray(m.grpcListeners))continue;
    const methods:Operation[]=[];
    for(const ref of m.grpcImports){
      for(const listener of m.grpcListeners){
        const entries=byToken.get(key(String(m.projectId),listener.pkg,ref.name))??[];
        for(const entry of entries){
          if(match(String(entry.node.metadata!.rpc),ref.rpc??node.name,true))methods.push(entry);
        }
      }
    }
    if(methods.length===1){
      const op=methods[0].node.metadata!;
      m.inferredGrpc={service:op.service,rpc:op.rpc,line:node.sourceLocation.startLine};
    }
  }
  // An external factory can be explored separately if both selected
  // projects install the same operation. It never establishes delivery.
  const factories=new Map<string,{id:string;version:string;digest:unknown}[]>();
  for(const n of builder.nodes.values()){
    const rpc=n.metadata?.grpcFactory as {service:string;rpc:string}|undefined;
    if(!rpc || !n.sourceLocation)continue;
    for(const row of packages){
      if(row.consumer!==n.metadata?.projectId || !row.packageVersion || row.status==="unknown" || row.status==="conflict")continue;
      const local=schemas.get(row.consumer+"/"+row.provider);
      if(!local || local.version!==row.packageVersion)continue;
      for(const op of local.operations){
        if(op.metadata?.service!==rpc.service || op.metadata.rpc!==rpc.rpc)continue;
        const id=row.provider+"/"+op.label;
        const group=factories.get(id)??[];
        group.push({id:n.id,version:local.version,digest:op.metadata?.protoDigest});
        factories.set(id,group);
      }
    }
  }
  return (link:WorkspaceLink,ref:Hint,rpc:string,from:string[],receivers:GraphNode[],matches:(wire:string)=>boolean)=>{
    const entries=byToken.get(key(link.source,link.client,ref.name))?.filter(op=>matches(String(op.node.metadata?.rpc)))??[];
    if(entries.length!==1)return;
    let senderEvidence:NonNullable<WorkspaceLink["automatic"]>["senderEvidence"];
    const sources=!from.length && link.review ? sourceApplications(link) : undefined;
    if(sources && link.review){
      from=[...sources.applications.keys()].sort();
      link.review.from=from;
    }
    const apps=from.map(id=>id.slice(link.source.length+1));
    const rows=clients(link,apps);
    const evidence=link.grpcClients??[];
    if(sources?.incomplete || !from.length){
      link.reason=from.length>1?"shared_sender":"unknown_sender";
      return;
    }
    if(from.length>1){
      // Multiple clients can share an inferred local handler only when
      // every sender registers this exact package once and refers to the
      // same address keys. Runtime values may still vary per application.
      const reference=evidence[0]?.variables;
      if(!reference?.length || !evidence[0].addressShape || rows.some(group=>group.length!==1 ||
          group[0].addressShape!==evidence[0].addressShape || !group[0].packages.includes(link.client) ||
          JSON.stringify(group[0].variables)!==JSON.stringify(reference))){
        link.reason="shared_sender";
        return;
      }
    } else if(evidence.length===1 && !evidence[0].packages.length){
      link.reason="client_registration_unverified";
      return;
    } else if(evidence.length>1 || (evidence[0] && !evidence[0].packages.includes(link.client))){
      link.reason="client_registration_conflict";
      return;
    } else if(sources) {
      const origin=sources.applications.get(from[0])!;
      senderEvidence={...origin.sourceLocation!,label:origin.label};
    }
    const operation=entries[0].node.metadata!;
    // An explicit @GrpcMethod may use a string constant instead of importing
    // the client token. Include it in collision checks before selecting anyone.
    const direct=declared.get(key(link.source,String(operation.service),String(operation.rpc).replace(/^./,c=>c.toLowerCase())))??[];
    if(direct.length){
      receivers=[...new Set([...receivers,...direct])];
      if(link.review){
        link.review.possibleEntries=receivers.map(n=>n.id).sort();
        delete link.review.importHint;
      }
    }
    if(!receivers.length && link.review){
      const group=factories.get(entries[0].provider+"/"+entries[0].node.label);
      if(group?.length){
        link.review.possibleEntries=[...new Set(group.map(n=>n.id))].sort();
        link.reason="unverified_rpc_address";
        const client=entries[0].node.metadata?.protoDigest;
        const files:NonNullable<typeof link.review.protoFiles>={};
        for(const server of group){
          if(client && server.digest && group.filter(f=>f.id===server.id).length===1)
            files[server.id]=client===server.digest?"same":"different";
        }
        if(Object.keys(files).length)link.review.protoFiles=files;
        link.review.factories={client:entries[0].version,servers:Object.fromEntries(group.map(f=>[f.id,f.version]))};
      }
      return;
    }
    const {node,version,locked}=entries[0];
    // A method declaration alone is not a Nest registration. Only prefer a
    // controller with a module edge and a matching bootstrap. Retain every
    // other declaration as evidence. Conditional registrations still compete.
    let otherDeclarations:NonNullable<WorkspaceLink["automatic"]>["otherDeclarations"];
    if(receivers.length>1){
      const candidates=receivers.filter(n=>{
        const owner=controllers.get(n.id);
        return !owner || registered.has(owner) || conditional.has(owner) || n.metadata?.apps || (n.metadata?.grpcListeners as Listener[]|undefined)?.length;
      });
      if(candidates.length===1 && registered.has(controllers.get(candidates[0].id)!) &&
          (candidates[0].metadata?.grpcListeners as Listener[]|undefined)?.some(l=>l.pkg===link.client)){
        otherDeclarations=receivers.filter(n=>n!==candidates[0]).map(n=>({...n.sourceLocation!,label:n.label}));
        receivers=candidates;
      }
    }
    if(receivers.length>1){
      link.status="ambiguous";
      link.reason="multiple_handlers";
      link.candidates=receivers.map(item=>item.id).sort();
      return;
    }
    const valid=receivers.flatMap(handler=>{
      const listeners=handler.metadata?.grpcListeners as Listener[] | undefined;
      const listenersHere=listeners?.filter(l=>l.pkg===link.client);
      if(!handler.sourceLocation || listenersHere?.length!==1 || handler.metadata?.projectId!==link.source)return [];
      const listener=listenersHere[0];
      if(!listener.app)return [];
      return [{handler,listener}];
    });
    if(!valid.length)return;
    const {handler,listener}=valid[0];
    const id=link.source+"::installed:"+node.id;
    if(!builder.hasNode(id))builder.addNode({...node,id,metadata:{...node.metadata,projectId:link.source,installed:true}});
    link.contract={id,...node.sourceLocation!,installed:locked,packageVersion:version,client:{...node.sourceLocation!,version},comparison:"unknown"};
    link.operation=node.label;
    link.automatic={module:ref.module,token:ref.name,method:rpc,senderEvidence,otherDeclarations,decorator:direct.includes(handler)||undefined,listener:{file:link.source+"/"+listener.file,startLine:listener.line}};
    link.applications=apps.length>1 ? {fromApps:apps,to:listener.app} : {from:apps[0],to:listener.app};
    link.destination=link.source;
    link.status="linked";
    link.handler=handler.id;
    link.server={...handler.sourceLocation!,startLine:Number(handler.metadata?.implementationLine??handler.sourceLocation!.startLine)};
    delete link.reason;
    delete link.review;
  };
}
