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
    ((e.metadata?.decorator === "EventPattern" && e.metadata.literalPattern) ||
      (e.metadata?.decorator === "Process" && e.metadata.literalQueue && e.metadata.literalJob)));
  for (const channel of check.channels) {
    const [source,app] = channel.from.split("/");
    const { client, transport, cluster, topic } = channel;
    const queue = transport === "bull";
    const compatible = (edge:typeof edges[number]) => {
      const m = edge.metadata;
      const caller = builder.nodes.get(edge.from)!;
      const declaration = builder.nodes.get(edge.to)!;
      if (caller.metadata?.projectId !== source || !belongs(caller,app,members.get(source)!) || !m) return false;
      if (queue) return edge.type==="enqueues" && m.transport==="bull" && m.operation==="add" &&
        m.literalQueue && declaration.label===client && m.job===topic;
      return edge.type==="publishes_to" && m.client===client && m.literalTopic &&
        ["emit","publish"].includes(String(m.operation)) && declaration.label===topic &&
        [transport,"nest-microservice"].includes(String(m.transport));
    };
    const publications=producers.filter(compatible);
    const channelLinks: WorkspaceLink[]=[];
    for (const edge of publications) {
      if (!edge.metadata) continue;
      const caller = builder.nodes.get(edge.from)!;
      const site = (edge.metadata.callSites as SourceLocation[] | undefined)?.[0];
      if (!site) continue;
      // A second publisher of the same topic or job must be in the same scope.
      const mixed = producers.some(other=>other.to===edge.to &&
        (!queue || !other.metadata?.job || other.metadata.job===topic) &&
        (!compatible(other) || other.metadata?.transport !== edge.metadata?.transport));
      const ids: string[] = [];
      for (const sub of channel.subscribers) {
        const pattern = sub.pattern ?? topic;
        if (!matches(pattern,topic)) continue;
        const [project,targetApp] = sub.target?.split("/") ?? [];
        const link: WorkspaceLink = {
          id: edge.id + "#" + sub.group, source, destination: project ?? sub.external, caller:caller.id,
          site:{file:site.file,startLine:site.startLine,endLine:site.endLine}, client,
          protocol:transport, operation:topic, status:"unresolved",
          channel:{id:edge.to,cluster,group:sub.group,replicas:sub.replicas,pattern},
        };
        ids.push(link.id);
        channelLinks.push(link);
        const saved=cache.take(link,channel);
        if (saved) {Object.assign(link,saved);continue;}
        if (mixed) { link.status="ambiguous"; link.reason="multiple_publishers"; continue; }
        if (sub.external) { link.status="external"; continue; }
        const member = members.get(project);
        if (!member?.available) { link.reason="missing_project"; continue; }
        const handlers = subscriptions.flatMap(s=>{
          const m = s.metadata!;
          const name = builder.nodes.get(s.from)?.label;
          if (queue ? m.decorator!=="Process" || name!==client || m.job!==topic :
            m.decorator!=="EventPattern" || name!==pattern) return [];
          if ((queue ? m.processor : m.consumer) + "." + m.handler !== sub.handler) return [];
          const handler = builder.nodes.get(s.to)!;
          return handler.metadata?.projectId === project && belongs(handler,targetApp,member) ? [handler] : [];
        });
        if (handlers.length > 1) { link.status="ambiguous"; link.reason="multiple_handlers"; continue; }
        const handler = handlers[0];
        if (!handler?.sourceLocation) { link.reason="missing_handler"; continue; }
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
