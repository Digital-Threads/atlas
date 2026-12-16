import type { WorkspaceCache } from "./cache.js";
import type { GraphBuilder } from "../core/graph.js";
import type { SourceLocation, WorkspaceLink } from "../core/types.js";
import type { WorkspaceCheck } from "./check.js";
import { belongs } from "./links.js";

function matches(pattern: string, topic: string) {
  const parts = pattern.split(".");
  const actual = topic.split(".");
  for (const [index,part] of parts.entries()) {
    if (part === ">") return index < actual.length;
    if (!actual[index] || (part !== "*" && part !== actual[index])) return false;
  }
  return actual.length === parts.length;
}

// Only explicit bindings can connect independent brokers. Keep publication and
// subscription as separate graph edges. A configured group is not a delivery receipt.
export function resolveChannels(builder: GraphBuilder, check: WorkspaceCheck, issues:string[],cache:WorkspaceCache) {
  const links: WorkspaceLink[] = [];
  if (!check.channels.length) return links;
  const members = new Map(check.projects.map(p=>[p.id,p]));
  const edges = [...builder.edges.values()];
  const producers = edges.filter(e=>e.type === "publishes_to" || e.type === "enqueues");
  const subscriptions = edges.filter(e=>e.type === "delivers_to" &&
    ((e.metadata?.decorator === "EventPattern" && (e.metadata.literalPattern || e.metadata.prefix)) ||
      (e.metadata?.decorator === "Process" && e.metadata.literalQueue && e.metadata.literalJob)));
  for (const channel of check.channels) {
    const [source,app] = channel.from.split("/");
    const { client, transport, cluster, topic } = channel;
    const queue = transport === "bull";
    const symbolic=(meta:Record<string,unknown>,expected:string)=>{
      const prefix=meta.prefix as {key:string;suffix:string}|undefined;
      return !!channel.prefixVariable && prefix?.key===channel.prefixVariable && prefix.suffix===expected;
    };
    // A second application publishing the same topic is safe only if its
    // complete channel has been explicitly reviewed with the same broker,
    // prefix, transport and subscribers. Different clients remain ambiguous.
    const equivalent=check.channels.filter(c=>c!==channel && c.from.split("/")[0]===source &&
      c.client===client && JSON.stringify({...c,from:channel.from})===JSON.stringify(channel));
    const compatible = (edge:typeof edges[number],ownerApp=app) => {
      const m = edge.metadata;
      const caller = builder.nodes.get(edge.from)!;
      const declaration = builder.nodes.get(edge.to)!;
      if (caller.metadata?.projectId !== source || !belongs(caller,ownerApp,members.get(source)!) || !m) return false;
      if (queue) return edge.type==="enqueues" && m.transport==="bull" && m.operation==="add" &&
        m.literalQueue && declaration.label===client && m.job===topic;
      return edge.type==="publishes_to" && m.client===client &&
        (channel.prefixVariable ? symbolic(m,topic) : m.literalTopic && declaration.label===topic) &&
        ["emit","publish"].includes(String(m.operation)) &&
        [transport,"nest-microservice"].includes(String(m.transport));
    };
    const publications=producers.filter(e=>compatible(e));
    if (!publications.length) issues.push("channel_publisher "+channel.from+" "+transport+" "+client+" "+topic);
    if (!channel.subscribers.some(s=>matches(s.pattern ?? topic,topic))) {
      issues.push("channel_subscription "+channel.from+" "+transport+" "+client+" "+topic);
    }
    const channelLinks: WorkspaceLink[]=[];
    for (const edge of publications) {
      if (!edge.metadata) continue;
      const caller = builder.nodes.get(edge.from)!;
      const site = (edge.metadata.callSites as SourceLocation[] | undefined)?.[0];
      if (!site) continue;
      // A second publisher of the same topic or job must be in the same scope.
      const mixed = producers.some(other=>other.to===edge.to &&
        (!queue || !other.metadata?.job || other.metadata.job===topic) &&
        (other.metadata?.transport !== edge.metadata?.transport ||
          (!compatible(other) && !equivalent.some(c=>compatible(other,c.from.split("/")[1])))));
      const ids: string[] = [];
      for (const sub of channel.subscribers) {
        const pattern = sub.pattern ?? topic;
        if (!matches(pattern,topic)) continue;
        const [project,targetApp] = sub.target?.split("/") ?? [];
        const link: WorkspaceLink = {
          id: edge.id + "#" + sub.group, source, destination: project ?? sub.external, caller:caller.id,
          site:{file:site.file,startLine:site.startLine,endLine:site.endLine}, client,
          protocol:transport, operation:topic, status:"unresolved",
          applications:source===project ? {from:app,to:targetApp} : undefined,
          channel:{id:edge.to,cluster,group:sub.group,replicas:sub.replicas,pattern,
            environment:check.environment,prefix:channel.prefix,prefixVariable:channel.prefixVariable},
        };
        ids.push(link.id);
        channelLinks.push(link);
        const saved=cache.take(link,channel);
        if (saved) {Object.assign(link,saved);continue;}
        if (mixed) { link.status="ambiguous"; link.reason="multiple_publishers"; continue; }
        const data=link.channel!;
        // The subscriber inherits the channel scope unless its deployment
        // explicitly states otherwise. Replicas never create extra edges.
        for (const field of ["transport","environment","cluster","prefix"] as const) {
          const expected=channel[field] ?? (field==="environment" ? check.environment : "") ?? "";
          const actual=sub[field];
          if (actual!==undefined && actual!==expected) {
            data.mismatch={field,expected,actual};
            link.reason="channel_scope";
            break;
          }
        }
        if (data.mismatch) continue;
        if (sub.external) { link.status="external"; continue; }
        const member = members.get(project);
        if (!member?.available) { link.reason="missing_project"; continue; }
        const named=subscriptions.filter(s=>{
          const m=s.metadata!;
          if(!queue && (channel.prefixVariable ? !symbolic(m,pattern) : !m.literalPattern))return false;
          if (m.decorator!==(queue?"Process":"EventPattern")) return false;
          if ((queue ? m.processor : m.consumer) + "." + m.handler !== sub.handler) return false;
          const handler=builder.nodes.get(s.to)!;
          return handler.metadata?.projectId===project && belongs(handler,targetApp,member);
        });
        const handlers=named.flatMap(s=>{
          const name=builder.nodes.get(s.from)?.label;
          const method=builder.nodes.get(s.to)!;
          if (!name) return [];
          const declared=s.metadata?.declaredTransport;
          const mismatch=declared && declared!==transport ? {field:"transport" as const,expected:transport,actual:String(declared)} :
            queue ? (name!==client ? {field:"queue" as const,expected:client,actual:name} :
            s.metadata?.job!==topic ? {field:"job" as const,expected:topic,actual:String(s.metadata?.job)} : undefined) :
            !channel.prefixVariable && name!==pattern ? {field:"pattern" as const,expected:pattern,actual:name} : undefined;
          if (!mismatch) return [method];
          if (named.length===1 && method.sourceLocation) {
            data.mismatch=mismatch;
            if (mismatch.field==="transport") link.reason="channel_scope";
            data.candidate={id:method.id,site:method.sourceLocation};
          }
          return [];
        });
        if (handlers.length>1) {
          link.status="ambiguous";
          link.candidates=handlers.map(h=>h.id).sort();
          link.reason="multiple_handlers";
          continue;
        }
        const handler = handlers[0];
        if (!handler?.sourceLocation) { link.reason ??= "missing_handler"; continue; }
        link.handler = handler.id;
        link.server = { ...handler.sourceLocation, startLine:Number(handler.metadata?.implementationLine ?? handler.sourceLocation.startLine) };
        link.status = "linked";
      }
      edge.metadata = { ...edge.metadata, subscriptions:ids };
    }
    for (const link of channelLinks) {
      if (!link.handler || !link.channel) continue;
      const {group,pattern,replicas,id}=link.channel;
      builder.addEdge({from:id,to:link.handler,type:"delivers_to",label:"group#"+group+(queue?"#"+topic:""),source:"config",
        metadata:{transport,cluster,job:queue?topic:undefined,group,pattern,replicas,configured:true}});
    }
    links.push(...channelLinks);
    if (channel.outbox) {
      const {writer,from,publisher}=channel.outbox;
      const [project,app]=from.split("/");
      const writers=[...builder.nodes.values()].filter(n=>n.type==="method" && n.label===writer &&
        n.metadata?.projectId===project && belongs(n,app,members.get(project)!));
      const writes=writers.flatMap(node=>{
        const sites=node.metadata?.outboxWrites as {topic:string;store:string;startLine:number;endLine:number}[] | undefined;
        return (sites ?? []).filter(site=>site.topic===topic).map(site=>({node,site}));
      });
      if (writes.length!==1) {
        issues.push("outbox_writer "+from+" "+writer+" "+topic);
        continue;
      }
      const {node,site}=writes[0];
      const pub=publications.filter(e=>builder.nodes.get(e.from)?.label===publisher);
      const id="outbox:"+[node.id,channel.from,client,topic,cluster].join("/");
      const link:WorkspaceLink={id,protocol:"outbox",source:project,destination:source,client,caller:node.id,
        operation:topic,status:"unresolved",site:{file:node.file!,startLine:site.startLine,endLine:site.endLine},
        applications:source===project ? {from:app,to:channel.from.split("/")[1]} : undefined,
        outbox:{store:site.store,transport,cluster,groups:[]}};
      links.push(link);
      const sites=pub[0]?.metadata?.callSites as SourceLocation[]|undefined;
      if (!pub.length || !sites?.length) {link.reason="missing_publisher";continue;}
      if (pub.length!==1 || sites.length!==1 || channelLinks.some(l=>l.reason==="multiple_publishers")) {
        link.reason="multiple_publishers";link.status="ambiguous";continue;
      }
      link.handler=pub[0].from;
      link.server={file:sites[0].file,startLine:sites[0].startLine,endLine:sites[0].endLine};
      link.status="linked";
      link.outbox!.groups=channelLinks.filter(l=>l.caller===link.handler).map(l=>l.id);
      builder.addEdge({from:node.id,to:link.handler,type:"references",label:id,source:"config",
        metadata:{configured:true,outbox:topic,cluster}});
    }
  }
  return links.sort((a,b)=>a.id.localeCompare(b.id));
}
