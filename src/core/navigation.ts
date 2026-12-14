import type { GraphEdge, GraphEdgeType, GraphNode } from "./types.js";

export const relationCategories = ["calls","events","data","external","structure"] as const;
export type Category = typeof relationCategories[number];
export type Direction = "outgoing" | "incoming" | "both";
export interface NavigationOptions {
  direction?: Direction;
  categories?: readonly Category[];
  maxDepth?: number | null;
}
interface TraceOptions extends NavigationOptions { maxNodes?: number; maxEdges?: number }
type Vertex = Pick<GraphNode,"id"|"type">;
type Link = Pick<GraphEdge,"id"|"from"|"to"|"type"|"metadata"> & {job?:string};
interface Network<N,E> {
  nodes: ReadonlyMap<string,N>;
  incoming: ReadonlyMap<string,readonly E[]>;
  outgoing: ReadonlyMap<string,readonly E[]>;
}

export function relationCategory(type:GraphEdgeType):Category {
  switch(type) {
    case "calls": case "handles": case "triggers": case "implements": return "calls";
    case "delivers_to": case "enqueues": case "processes": case "schedules": case "publishes_to": return "events";
    case "reads": case "writes": case "creates": case "alters": case "drops": case "indexes": return "data";
    case "connects_to": return "external";
    default: return "structure";
  }
}

function priority(type: GraphEdgeType) {
  if (["handles","calls","reads","writes","publishes_to","delivers_to","enqueues","processes","targets","exposes","deploys"].includes(type)) return 0;
  if (["injects","implements","uses","connects_to","configures","builds","publishes","triggers","schedules"].includes(type)) return 1;
  if (["depends_on","references","imports","exports","provides"].includes(type)) return 2;
  return 3;
}

interface Hop<N,E> {
  parent: number;
  node: N;
  edge: E;
  reversed: boolean;
  depth: number;
}
interface Root<N> {node:N; depth:0; edge?:undefined}
export interface TraceResult<N,E> {
  visits:(Root<N>|Hop<N,E>)[];
  links:Hop<N,E>[];
  limited:boolean;
  truncated:boolean;
}
export interface PathResult<N,E> {
  status:"found"|"same"|"unreachable"|"limit"|"missing";
  nodes:N[];
  edges:E[];
  reversed:boolean[];
}

// Both consumers pass their existing adjacency lists, so a viewer query never
// has to reconstruct the full graph. The edge always retains its true direction.
function traverse<N extends Vertex,E extends Link>(index:Network<N,E>,start:N,options:TraceOptions,goal?:string) {
  const trace = goal === undefined;
  const allowed = options.categories && new Set(options.categories);
  const direction=options.direction ?? "outgoing";
  const depth=options.maxDepth===null ? Infinity : options.maxDepth ?? (trace ? 3 : 20);
  const visits:TraceResult<N,E>["visits"]=[{node:start,depth:0}];
  const tree:TraceResult<N,E>={visits,links:[],limited:false,truncated:false};
  const used=new Set<string>();
  const visited=new Set([start.id]);
  // Two jobs on one queue can have disjoint consumers. Reaching the queue
  // via job A must neither reach job B's worker nor suppress a later B route.
  const job=(e?:E)=>e?.job ?? e?.metadata?.job;
  const queueStates=new Map<string,Set<unknown>>();
  if(start.type==="queue") queueStates.set(start.id,new Set([undefined]));
  for(let cursor=0;cursor<visits.length;cursor++) {
    const current=visits[cursor];
    const id=current.node.id;
    const candidates:{edge:E; reversed:boolean}[]=[];
    for(const reversed of [false,true]) {
      const entries=(reversed ? index.incoming : index.outgoing).get(id) ?? [];
      for(const edge of entries) {
        if(allowed && !allowed.has(relationCategory(edge.type))) continue;
        // Trace can follow a port to its implementing adapter. A directed
        // shortest-path query only follows physical arrows.
        const inverse=trace && edge.type==="implements" ? !reversed : reversed;
        if(direction!=="both" && inverse!==(direction==="incoming")) continue;
        if(current.node.type==="queue" && current.edge) {
          const a=job(current.edge),b=job(edge);
          const consumes=current.edge.type==="delivers_to" || edge.type==="delivers_to";
          const emits=[current.edge.type,edge.type].some(t=>t==="enqueues" || t==="schedules");
          if((a && b || consumes && emits) && a!=="any" && b!=="any" && a!==b) continue;
        }
        candidates.push({edge,reversed});
      }
    }
    candidates.sort((a,b)=>priority(a.edge.type)-priority(b.edge.type) || a.edge.id.localeCompare(b.edge.id));
    for(const {edge,reversed} of candidates) {
      const next=index.nodes.get(reversed ? edge.from : edge.to);
      if(!next) continue;
      const queue=next.type==="queue";
      const known=queue ? queueStates.get(next.id)?.has(job(edge)) : visited.has(next.id);
      if(current.depth>=depth) {
        if(!known || (trace && !used.has(edge.id))) tree.limited=true;
        continue;
      }
      if(known && (!trace || used.has(edge.id))) continue;
      const hop={parent:cursor,node:next,edge,reversed,depth:current.depth+1};
      if(trace && ((!known && visits.length >= (options.maxNodes ?? 400)) ||
        (!used.has(edge.id) && tree.links.length >= (options.maxEdges ?? 1200)))) {
        tree.truncated=true;
        return tree;
      }
      if(trace && !used.has(edge.id)) {
        used.add(edge.id);
        tree.links.push(hop);
      }
      if(known) continue;
      if(queue) {
        const states=queueStates.get(next.id) ?? new Set();
        states.add(job(edge));
        queueStates.set(next.id,states);
      }
      visited.add(next.id);
      visits.push(hop);
      if(next.id===goal) return tree;
    }
  }
  return tree;
}

export function traceBranch<N,E>(tree:TraceResult<N,E>,tip?:Hop<N,E>):PathResult<N,E> {
  const result:PathResult<N,E>={status:tip?"found":"same",nodes:[],edges:[],reversed:[]};
  let cursor:Hop<N,E>|Root<N>|undefined=tip ?? tree.visits[0];
  if(!cursor) return {...result,status:"missing"};
  for(;;) {
    result.nodes.push(cursor.node);
    if(!("parent" in cursor)) break;
    result.edges.push(cursor.edge);
    result.reversed.push(cursor.reversed);
    cursor=tree.visits[cursor.parent];
  }
  result.nodes.reverse();
  result.edges.reverse();
  result.reversed.reverse();
  return result;
}

export function explorePath<N extends Vertex,E extends Link>(
  index:Network<N,E>,from:string,to:string,options:NavigationOptions={}
):PathResult<N,E> {
  const start=index.nodes.get(from);
  if(!start || !index.nodes.has(to)) return {status:"missing",nodes:[],edges:[],reversed:[]};
  if(from===to) return {status:"same",nodes:[start],edges:[],reversed:[]};
  const tree=traverse(index,start,options,to);
  const last=tree.visits.at(-1)!;
  if(last.node.id===to && "parent" in last) return traceBranch(tree,last);
  return {status:tree.limited?"limit":"unreachable",nodes:[],edges:[],reversed:[]};
}

export function traceRelations<N extends Vertex,E extends Link>(
  index:Network<N,E>,root:string,options:TraceOptions={}
):TraceResult<N,E> {
  const start=index.nodes.get(root);
  return start ? traverse(index,start,options) : {visits:[],links:[],limited:false,truncated:false};
}
