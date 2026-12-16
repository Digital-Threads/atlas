import type { ArchitectureGraph } from "./types.js";

type Origin={file:string;line:number};
export type ClientBridge={
  provider:Origin; mapping:Origin; adapter:Origin & {name:string};
  helper?:Origin & {name:string}; label:string; document:Origin;
};
export type ClientRequest = {
  contract?:Origin & {package:string;version?:string;path:string[];linked?:boolean;requested?:string;wrapped?:boolean};
  bridges?:ClientBridge[];
  label:string; line:number; via:string;
  source:"http"|"document"|"hook";
  document?:{file:string;line:number};
  receiver?:string; branch?:{flag:string;truthy:boolean;line:number};
  factory?:{name:string;line:number};
};
export type ClientUnit = {
  contractCalls?:{package:string;path:string[];line:number;via:string;wrapped:boolean}[];
  scope?:string; name:string; file:string; line:number; component:boolean; terms:string[];
  calls:{to:number;line:number}[]; requests:ClientRequest[];
};
type Destination = {id:string;project?:string;label:string;type?:string};
export type ClientIndex = {project?:string; units:ClientUnit[]};
export type ClientPath = {client:ClientIndex; steps:{unit:ClientUnit;line:number}[]; request:ClientRequest};

// Client names cannot establish the host, auth context, environment or API
// version. These are navigation candidates, never graph edges or runtime links.
export function clientIndexes(graph:ArchitectureGraph) {
  const clients:ClientIndex[]=[];
  for(const node of graph.nodes) {
    if(node.type!=="project" || !Array.isArray(node.metadata?.clientUnits))continue;
    const project=typeof node.metadata.projectId==="string" ? node.metadata.projectId : undefined;
    clients.push({project,units:node.metadata.clientUnits as ClientUnit[]});
  }
  return clients.length ? clients : undefined;
}

export type ApiDeclaration={kind:"openapi"|"graphql"|"typescript";line?:number;label:string;file:string;bases?:string[];project?:string};
export function apiDeclarations(graph:ArchitectureGraph) {
  const list:ApiDeclaration[]=[];
  for(const node of graph.nodes) {
    if(node.type!=="project" || !Array.isArray(node.metadata?.apiDeclarations))continue;
    const project=typeof node.metadata.projectId==="string"?node.metadata.projectId:undefined;
    for(const declaration of node.metadata.apiDeclarations as ApiDeclaration[])list.push({...declaration,project});
  }
  return list.length?list:undefined;
}

const param=(s:string)=>/^(:[\w-]+|\{[\w-]+\})$/.test(s);
export function clientDeclarations(request:ClientRequest,declarations?:ApiDeclaration[]) {
  if(!declarations)return [];
  if(request.source!=="http")return declarations.filter(d=>d.kind==="graphql" && d.label===request.label);
  const [verb,path]=request.label.split(" ");
  const parts=path.split("/");
  return declarations.filter(d=>{
    if(d.kind==="graphql" || !d.label.startsWith(verb+" "))return false;
    const pattern=d.label.slice(verb.length+1);
    return ["",...d.bases??[]].some(base=>{
      const target=((base+pattern).replace(/\/$/,"")||"/").split("/");
      return target.length===parts.length && target.every((p,i)=>p===parts[i] || (param(p) && !!parts[i]));
    });
  });
}

type Match="operation"|"path"|"suffix"|"parameter";
export function clientMatches(request:ClientRequest,routes:Destination[],declarations:ApiDeclaration[]=[]) {
  const candidates:{route:Destination;match:Match;rank:number;documented?:boolean}[]=[];
  const [verb,path]=request.label.split(" ");
  const parts=request.source==="http" && path ? path.split("/").slice(1) : [];
  for(const route of routes) {
    if(route.type==="unresolved_operation")continue;
    if(route.label===request.label) {
      candidates.push({route,match:request.source==="http"?"path":"operation",rank:0});
      continue;
    }
    if(!parts.length || route.type!=="route" || path==="/")continue;
    const [method,pattern]=route.label.split(" ");
    if(verb!==method || !pattern)continue;
    const target=pattern.split("/").slice(1);
    const offset=target.length-parts.length;
    if(offset<0 || parts.every(param) || target.every(param))continue;
    // A catch-all /:id under an unknown prefix is not evidence for /orders.
    if(offset && !parts.some((p,i)=>!param(p) && p===target[offset+i]))continue;
    let substitutions=0;
    if(parts.every((part,i)=>{
      const server=target[i+offset];
      if(part===server)return true;
      if(!param(server) || !part.length)return false;
      if(!param(part))substitutions++;
      return true;
    })) {
      // A declared prefix corroborates a shape, not the deployed host.
      const documented=!!offset && declarations.some(d=>{
        const [declared,relative]=d.label.split(" ");
        return declared===method && d.bases?.some(base=>
          (base+(relative==="/"?"":relative)).replace(/\{[\w-]+\}/g,":param")===pattern.replace(/:[\w-]+/g,":param"));
      });
      candidates.push({route,match:offset?"suffix":"parameter",rank:(offset?2:1)+(substitutions?2:0)-(documented?0.5:0),documented});
    }
  }
  // An exact static path is a stronger lead than a wildcard accepting its
  // literal segment. Retain all other possibilities, including equal ties.
  return candidates.sort((a,b)=>a.rank-b.rank);
}

// One shortest path per request site from the chosen component. Avoid
// serialising the cartesian product of reusable components and their pages.
export function clientPaths(client:ClientIndex,start:number) {
  const paths:ClientPath[]=[];
  if(!client.units[start])return paths;
  const seen=new Set([start]);
  const queue=[{id:start,steps:[] as ClientPath["steps"]}];
  for(let i=0;i<queue.length;i++) {
    const {id,steps}=queue[i];
    const unit=client.units[id];
    for(const request of unit.requests)paths.push({client,steps:[...steps,{unit,line:request.line}],request});
    for(const {to,line} of unit.calls)if(!seen.has(to)) {
      seen.add(to);
      queue.push({id:to,steps:[...steps,{unit,line}]});
    }
  }
  return paths;
}

// Rank reverse links against the whole snapshot. Filtering by impact first
// would make a suffix look authoritative when another service has the exact URL.
export function clientCallers(clients:ClientIndex[]|undefined,routes:Destination[],
  scope?:{routes:Destination[];apiDeclarations?:ApiDeclaration[]}) {
  type Caller={client:ClientIndex;unit:ClientUnit;request:ClientRequest;bridge?:ClientBridge;
    route:Destination;match:Match; stronger?:Destination[]; ties?:number};
  const result:Caller[]=[];
  if(!routes.length)return result;
  const subset=new Set(routes.map(r=>r.id));
  const cache=new Map<string,ReturnType<typeof clientMatches>>();
  for(const client of clients??[])for(const unit of client.units)for(const request of unit.requests) {
    const key=request.source+" "+request.label;
    let matches=cache.get(key);
    if(!matches) {
      matches=clientMatches(request,routes);
      if(matches.length && scope) matches=clientMatches(request,scope.routes,clientDeclarations(request,scope.apiDeclarations));
      cache.set(key,matches);
    }
    const best=matches.filter(m=>m.rank===matches[0].rank);
    for(const candidate of matches) {
      if(!subset.has(candidate.route.id)) continue;
      const stronger=candidate.rank>best[0].rank ? best.map(m=>m.route) : undefined;
      result.push({client,unit,request,...candidate,stronger,ties:!stronger && best.length>1 ? best.length : undefined});
    }
    for(const bridge of request.bridges??[])for(const route of routes) {
      if(route.type!=="graphql_operation" || route.label!==bridge.label) continue;
      const count=(scope?.routes??routes).filter(r=>r.type==="graphql_operation" && r.label===bridge.label).length;
      result.push({client,unit,request,bridge,route,match:"operation",ties:count>1?count:undefined});
    }
  }
  return result.sort((a,b)=>Number(!!a.stronger)-Number(!!b.stronger));
}

// Walk backwards until the first React component on each branch. The
// snapshot is immutable, so the reverse index can be shared across requests.
const incomingCalls=new WeakMap<ClientIndex,Map<ClientUnit,Set<ClientUnit>>>();
export function clientComponents(client:ClientIndex,unit:ClientUnit) {
  let incoming=incomingCalls.get(client);
  if(!incoming) {
    incoming=new Map();
    for(const caller of client.units)for(const call of caller.calls) {
      const target=client.units[call.to];
      if(!target)continue;
      const parents=incoming.get(target)??new Set();
      parents.add(caller);
      incoming.set(target,parents);
    }
    incomingCalls.set(client,incoming);
  }
  const queue=new Set([unit]);
  const components:ClientUnit[]=[];
  for(const current of queue) {
    if(current.component)components.push(current);
    else for(const parent of incoming.get(current)??[])queue.add(parent);
  }
  return components;
}
