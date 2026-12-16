import type { RequestIndex } from "./request-flow.js";

type Action = RequestIndex["methods"][string]["actions"][number];
type Branch = "callback" | "catch";
type Path = {
  owner:string;
  parent?:Path;
  position?:number;
  branch?:Branch;
  conditional:boolean;
};
export type RequestEffect = Pick<Path,"owner"|"branch"|"conditional"> & {action:Action; via:number[]};

export function isEffect(action:Action) {
  return !!action.remote || ["write","read","publish","external"].includes(action.kind);
}

// One shortest example per source site and execution context. Never concatenate
// siblings or use a module's injections as proof of a method call.
export type MissingCall={owner:string;action:Action};
export function requestEffects(index:RequestIndex, handler:string, reachable?:ReadonlySet<string>, missing?:Map<Action,MissingCall>,
  methods?:Map<string,string>) {
  const effects:RequestEffect[]=[];
  const queue:Path[]=[{owner:handler,conditional:false}];
  const seen=new Set<string>();
  const unresolved=new Set<string>();
  for(let i=0;i<queue.length;i++) {
    const path=queue[i];
    const {owner}=path;
    const key=JSON.stringify([owner,path.branch,path.conditional]);
    if (seen.has(key)) continue;
    seen.add(key);
    const method=index.methods[owner];
    if(!method) {unresolved.add(owner);continue;}
    for(const [position,action] of method.actions.entries()) {
      const {site,target,gap}=action;
      const branch=path.branch==="catch" || site.context.includes("catch") ? "catch" :
        path.branch || (site.context.includes("callback") ? "callback" : undefined);
      const conditional=path.conditional || site.context.includes("conditional") ||
        !!site.guards?.some(g=>!["join","try"].includes(g.kind));
      if(isEffect(action)) {
        const via=[position];
        for(let cursor=path;cursor.parent;cursor=cursor.parent) via.push(cursor.position!);
        effects.push({owner,branch,conditional,action,via:via.reverse()});
      }
      if(action.kind!=="call" || (reachable && !reachable.has(target))) continue;
      if(gap && gap.kind!=="preview") {
        if(gap.kind!=="external") { unresolved.add(target); missing?.set(action,{owner,action}); }
        continue;
      }
      // A loop through a catch/callback must not move a previously seen
      // operation into that branch when the viewer would stop at the cycle.
      let ancestor:Path|undefined=path;
      while(ancestor && ancestor.owner!==target) ancestor=ancestor.parent;
      if(!ancestor) {
        // Only collect source matches along calls the viewer can follow. An
        // injected provider or an unresolved method is not a reachable caller.
        if (methods && !methods.has(target) && index.methods[target]) methods.set(target,action.label);
        queue.push({owner:target,position,branch,conditional,parent:path});
      }
    }
  }
  return {effects,unresolved:unresolved.size};
}


// Enumerate on demand. Reverse reachability prunes unrelated subtrees. The
// explicit stack bounds memory by the graph size even for a diamond lattice.
// A null checkpoint lets the UI pause a search with many cyclic dead ends.
export function* alternativeEffectPaths(index:RequestIndex,handler:string,via:readonly number[]):Generator<number[]|null> {
  if(!via.length) return;
  let owner=handler;
  const last=via[via.length-1];
  for(const pos of via.slice(0,-1)) {
    const a=index.methods[owner]?.actions[pos];
    if(!a || a.kind!=="call" || (a.gap && a.gap.kind!=="preview")) return;
    owner=a.target;
  }
  const effect=index.methods[owner]?.actions[last];
  if(!effect || !isEffect(effect) || handler===owner) return;
  const parents=new Map<string,Set<string>>();
  const queue=new Set([handler]);
  for(const id of queue) {
    if(id===owner) continue;
    for(const a of index.methods[id]?.actions ?? []) {
      if(a.kind!=="call" || (a.gap && a.gap.kind!=="preview")) continue;
      const callers=parents.get(a.target) ?? new Set<string>();
      callers.add(id);
      parents.set(a.target,callers);
      queue.add(a.target);
    }
  }
  const possible=new Set([owner]);
  for(const id of possible) for(const p of parents.get(id) ?? []) possible.add(p);
  const stack=[{id:handler,next:0}];
  const active=new Set([handler]);
  let work=0;
  while(stack.length) {
    if(++work===4096) {work=0;yield null;}
    const frame=stack[stack.length-1];
    const action=index.methods[frame.id]?.actions[frame.next++];
    if(!action) {stack.pop();active.delete(frame.id);continue;}
    if(action.kind!=="call" || (action.gap && action.gap.kind!=="preview") ||
      !possible.has(action.target) || active.has(action.target)) continue;
    if(action.target===owner) {
      const path=[...stack.map(f=>f.next-1),last];
      if(via.length!==path.length || via.some((n,i)=>n!==path[i])) yield path;
    } else {
      active.add(action.target);
      stack.push({id:action.target,next:0});
    }
  }
}
