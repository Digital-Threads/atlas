import type { GraphNode, GraphNodeType } from "./types.js";
import type { CatalogIndex, Item, Relation } from "./impact.js";

const text = (v: unknown) => typeof v === "string" && v && !v.includes("ATLAS_TEMPLATE_VALUE") ? v : undefined;
const number = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : undefined;
const names = (v: unknown) => Array.isArray(v) ? v.flatMap(n=>text(n) ?? []) : undefined;
const object = (v: unknown) => v && typeof v==="object" ? v as Record<string,unknown> : {};
const kinds = new Set<GraphNodeType>(["workflow","pipeline_job","build_stage","container_image","scheduled_job",
  "deployment","container","infrastructure_service","ingress","secret","config_map","config","environment_variable","environment"]);

export type OperationMode = "runtime" | "schedules" | "delivery" | "configuration";
export type ScheduleState = "disabled" | "suspended" | "conditional" | "configured" | "unknown";
export interface OperationFacts {
  platform?: string; kind?: string; environment?: string; image?: string; replicas?: number; init?: boolean;
  ports?: string[]; checks?: string[]; hosts?: string[]; tls?: boolean; keys?: string[];
  minimum?: number; maximum?: number; stage?: string; order?: number; runner?: string;
  triggers?: string[]; concurrency?: string; expression?: string; timeZone?: string;
  state?: ScheduleState; every?: boolean; localBuild?: boolean; sensitive?: boolean;
}

function scheduleState(m: Record<string,unknown>): ScheduleState {
  if (m.disabled===true) return "disabled";
  if (m.suspend===true) return "suspended";
  if (m.conditional===true) return "conditional";
  if (m.stateUnknown || !text(m.expression) || (m.suspend!==undefined && m.suspend!==false)) return "unknown";
  return "configured";
}

// Never copy commands, probes, literal env values, workflow inputs or secret payloads.
export function operationFacts(node: GraphNode): OperationFacts | undefined {
  if (!kinds.has(node.type)) return;
  const m = node.metadata ?? {};
  const shared = node.type==="environment_variable" || node.type==="container_image";
  const facts: OperationFacts = {platform:node.framework, kind:text(m.kind), environment:shared ? undefined : text(m.environment)};
  switch (node.type) {
    case "scheduled_job":
      return {...facts, expression:text(m.expression), timeZone:text(m.timeZone), state:scheduleState(m),
        concurrency:text(m.concurrencyPolicy), every:m.every===true || undefined};
    case "workflow":
      return {...facts, triggers:names(m.triggers) ?? (typeof m.triggers==="string" ? [m.triggers] : Object.keys(object(m.triggers)))};
    case "pipeline_job": return {...facts,stage:text(m.stage),runner:text(m.runner)};
    case "build_stage": return {...facts,order:number(m.order),image:text(m.baseImage)};
    case "container_image": return {...facts,localBuild:m.localBuild===true || undefined};
    case "deployment": return {...facts,replicas:number(m.replicas)};
    case "ingress":
      return {...facts, hosts:Array.isArray(m.rules) ? m.rules.flatMap(r=>text(object(r).host) ?? []) : [],
        tls:Array.isArray(m.tls) && m.tls.length>0};
    case "container": case "infrastructure_service": {
      const ports = Array.isArray(m.ports) ? m.ports.flatMap(p=>{
        if (typeof p==="string" || typeof p==="number") return /^[\d.:-]+(\/(tcp|udp))?$/.test(String(p)) ? [String(p)] : [];
        const v=object(p);
        const port=number(v.containerPort ?? v.port ?? v.published);
        const target=number(v.targetPort ?? v.target) ?? text(v.targetPort);
        return port ? [String(port)+(target ? " → "+target : "")] : [];
      }) : [];
      const checks = ["readinessProbe","livenessProbe","startupProbe","healthcheck"].filter(key=>m[key] && object(m[key]).disable!==true);
      return {...facts, ports, checks, image:text(m.image),init:m.initContainer===true || undefined};
    }
    case "config": case "secret": case "config_map":
      return {...facts, keys:names(m.keys)?.sort(), minimum:number(m.minReplicas), maximum:number(m.maxReplicas)};
    case "environment_variable": return {...facts, sensitive:m.sensitive===true || undefined};
    default: return facts;
  }
}

export function operationMode(node: Item): OperationMode | undefined {
  switch (node.type) {
    case "scheduled_job": return "schedules";
    case "workflow": case "pipeline_job": case "container_image": case "build_stage": return "delivery";
    case "deployment": return node.ops?.platform==="kubernetes" ? "runtime" : "delivery";
    case "ingress": case "infrastructure_service": case "container": return "runtime";
    case "config": return node.ops?.platform==="github-action" ? "delivery" : "configuration";
    case "environment_variable": case "config_map": case "secret": return "configuration";
  }
}

const order = ["ingress","infrastructure_service","deployment","container","workflow","pipeline_job","build_stage","container_image",
  "environment_variable","config_map","secret","config"];
const sortName = new Intl.Collator("ru",{numeric:true});
export function indexInfrastructure(catalog: CatalogIndex, project?: string) {
  const all = [...catalog.nodes.values()].filter(n=>n.ops && (!project || project===n.project));
  const environments = new Set<string>();
  const membership = new Map<string, Set<string>>();
  const attach = (id:string,env?:string)=>{
    if (!env) return;
    environments.add(env);
    membership.get(id)?.add(env);
  };
  for (const item of all) {
    membership.set(item.id,new Set());
    attach(item.id,item.ops?.environment);
    for (const link of catalog.outgoing.get(item.id) ?? []) {
      if (link.type==="runs_in") attach(item.id,catalog.nodes.get(link.to)?.ops?.environment);
    }
  }
  // A variable or image may be referenced by many independent deployments.
  // Propagate only to the shared resource, never back out to another consumer.
  for (const item of all) {
    for (const edge of catalog.outgoing.get(item.id) ?? []) {
      const peer=catalog.nodes.get(edge.to);
      if (!peer?.ops || peer.project!==item.project) continue;
      if (item.type==="workflow" && peer.type==="pipeline_job" && edge.type==="contains") {
        for (const env of membership.get(peer.id) ?? []) attach(item.id,env);
      }
      if (peer.type==="container_image" || peer.type==="environment_variable" || peer.ops.platform==="github-action") {
        for (const env of membership.get(item.id) ?? []) attach(peer.id,env);
      }
    }
  }
  const items=all.filter(n=>operationMode(n)).sort((a,b)=>order.indexOf(a.type)-order.indexOf(b.type)
    || (a.ops?.order ?? 0)-(b.ops?.order ?? 0) || sortName.compare(a.label,b.label) || a.id.localeCompare(b.id));
  const includes = (item: Item,env?:string) => {
    const scope=membership.get(item.id);
    return !!scope && (!env || (env==="*" ? scope.size===0 : scope.has(env)));
  };
  function links(item: Item, env?:string, reverse=false) {
    return ((reverse ? catalog.incoming : catalog.outgoing).get(item.id) ?? []).flatMap(edge=>{
      const peer=catalog.nodes.get(reverse?edge.from:edge.to);
      return peer && peer.project===item.project && operationMode(peer) && includes(peer,env) ? [{peer,edge}] : [];
    });
  }
  return {items, environments:[...environments].sort(), membership, includes, links};
}
export type Infrastructure = ReturnType<typeof indexInfrastructure>;

export interface ScheduleStep { item: Item; edge: Relation; from: Item; depth: number }
export function scheduleActions(catalog: CatalogIndex, root: Item) {
  const steps: ScheduleStep[]=[];
  const visited=new Set<string>();
  const queue=[{item:root,depth:0,job:undefined as string | undefined}];
  let limited=false;
  for (let i=0;i<queue.length;i++) {
    const {item,depth,job}=queue[i];
    const key=JSON.stringify([item.id,job]);
    if (visited.has(key)) continue;
    visited.add(key);
    for (const edge of catalog.outgoing.get(item.id) ?? []) {
      if (!["schedules","triggers","delivers_to","calls","reads","writes","enqueues","publishes_to","connects_to","processes","uses","configures"].includes(edge.type)) continue;
      if (item.type==="queue" && edge.type==="delivers_to" && edge.job!=="any" && (!job || edge.job!==job)) continue;
      const peer=catalog.nodes.get(edge.to);
      if (!peer || peer.type==="file") continue;
      if (depth>=12 || steps.length>=160) { limited=true; continue; }
      steps.push({from:item,item:peer,edge,depth});
      if (["queue","method","processor","container","message_topic"].includes(peer.type)) {
        queue.push({item:peer,depth:depth+1,job:peer.type==="queue" ? edge.job : undefined});
      }
    }
  }
  return {steps,limited};
}

// Build a single declared route around the selection. Sibling alternatives
// remain available through links rather than implying every hop is unique.
export function runtimePath(index: Infrastructure, selected: Item, env?: string) {
  if (!index.includes(selected,env) || operationMode(selected)!=="runtime") return [];
  const chain: GraphNodeType[]=["ingress","infrastructure_service","deployment","container"];
  const edges=["exposes","targets","contains"];
  const at=chain.indexOf(selected.type);
  const path=[selected];
  const next=(item:Item,step:number,reverse=false)=>index.links(item,env,reverse)
    .filter(({peer,edge})=>peer.type===chain[step] && edge.type===edges[reverse ? step : step-1])
    .sort((a,b)=>Number(!!a.peer.ops?.init)-Number(!!b.peer.ops?.init) || a.peer.id.localeCompare(b.peer.id))[0]?.peer;
  for(let step=at-1;step>=0;step--) {
    const prior=next(path[0],step,true);
    if (!prior) break;
    path.unshift(prior);
  }
  for(let step=at+1;step<chain.length;step++) {
    const following=next(path.at(-1)!,step);
    if (!following) break;
    path.push(following);
  }
  return path;
}

export interface EnvironmentRow {
  id:string; left?:Item; right?:Item; owner?:string; changed:boolean;
}

export function compareEnvironments(index: Infrastructure, left: string, right: string) {
  const rows=new Map<string,EnvironmentRow>();
  const signature=(item:Item,env:string)=>{
    const facts={...item.ops,environment:undefined};
    const connections=index.links(item,env).map(({edge,peer})=>[edge.type,peer.type,peer.label].join("|")).sort();
    return JSON.stringify([facts,connections]);
  };
  for (const side of ["left","right"] as const) {
    const env=side==="left" ? left : right;
    if (!env) continue;
    for(const item of index.items) {
      if (!index.includes(item,env)) continue;
      const parent=index.links(item,env,true).find(({peer,edge})=>
        (edge.type==="contains" || edge.type==="triggers") && ["deployment","scheduled_job","workflow"].includes(peer.type))?.peer;
      const owner=parent?.label;
      const key=JSON.stringify([item.project,item.type,item.ops?.platform,item.ops?.kind,owner,item.label]);
      // Do not silently overwrite a second resource with the same display name.
      let id=key;
      if (rows.get(id)?.[side]) id=key+":"+item.id;
      const row=rows.get(id) ?? {id,owner,changed:true};
      row[side]=item;
      if (row.left && row.right) row.changed=signature(row.left,left)!==signature(row.right,right);
      rows.set(id,row);
    }
  }
  return [...rows.values()].sort((a,b)=>Number(b.changed)-Number(a.changed));
}

// Restrict the verbal summary to patterns we can describe without calculating
// the next run, guessing a timezone or expanding day-of-month rules.
export function scheduleSummary(facts: OperationFacts, locale: "en" | "ru" = "ru") {
  const expression=facts.expression;
  if (!expression || facts.kind==="interval" || facts.kind==="timeout" || facts.every) return;
  if (expression==="CronExpression.EVERY_DAY_AT_MIDNIGHT") return (locale==="en" ? "Daily at 00:00" : "Ежедневно в 00:00");
  if (expression==="CronExpression.EVERY_HOUR") return (locale==="en" ? "Every hour" : "Каждый час");
  if (expression==="CronExpression.EVERY_MINUTE") return (locale==="en" ? "Every minute" : "Каждую минуту");
  const parts=expression.trim().split(/\s+/);
  if(parts.length===6 && parts.slice(1).every(p=>p==="*")) {
    if(parts[0]==="*" || parts[0]==="*/1")return locale==="en" ? "Every second" : "Каждую секунду";
    const seconds=parts[0].match(/^\*\/(2|3|4|5|6|10|12|15|20|30)$/)?.[1];
    if(seconds)return locale==="en" ? "Every "+seconds+" seconds" :
      "Каждые "+seconds+(Number(seconds)<5 ? " секунды" : " секунд");
  }
  if (parts.length===6 && parts[0]==="0") parts.shift();
  if (parts.length!==5) return;
  const [minute,hour,day,month,weekday]=parts;
  if (day!=="*" || month!=="*") return;
  if (weekday==="*" && hour==="*") {
    if (minute==="*") return (locale==="en" ? "Every minute" : "Каждую минуту");
    if (minute==="0") return (locale==="en" ? "Every hour" : "Каждый час");
    const step=minute.match(/^\*\/(5|10|15|20|30)$/);
    if (step) return locale==="en" ? "Every "+step[1]+" minutes" : "Каждые "+step[1]+" минут";
  }
  if (!/^[0-5]?\d$/.test(minute) || !/^(?:\d|[01]\d|2[0-3])(?:,(?:\d|[01]\d|2[0-3])){0,3}$/.test(hour)) return;
  const days=weekday==="*" ? (locale==="en" ? "Daily" : "Ежедневно") : weekday==="1-5" ? (locale==="en" ? "Weekdays" : "По будням") : undefined;
  if (!days) return;
  const times=hour.split(",").map(h=>h.padStart(2,"0")+":"+minute.padStart(2,"0"));
  return days+(locale==="en" ? " at " : " в ")+new Intl.ListFormat(locale).format(times);
}
