import type { ArchitectureGraph, GraphEdge, RuntimeTraceEvent } from "../core/types.js";

// Keep only the tree of observed static edges. Raw trace and span identifiers
// are useful during import but do not belong in a portable report.
export function runtimePaths(graph:ArchitectureGraph) {
  type Span = { test?:boolean; parent?:string; edge?:GraphEdge; children:Span[] };
  const nodes=new Map<string,Span>();
  function record(event:RuntimeTraceEvent, edge?:GraphEdge) {
    const span=event.span;
    if (!span) return;
    if (span.snapshot!==(graph.workspace?.revision ?? graph.project.createdAt))
      throw new Error("Runtime span snapshot does not match this report");
    const key=(id:string)=>JSON.stringify([span.traceId,id]);
    if (nodes.has(key(span.id))) throw new Error("Duplicate runtime span in one trace");
    const exact=edge && edge.source!=="runtime" && event.from===edge.from && event.to===edge.to;
    nodes.set(key(span.id),{test:event.metadata?.atlasContext==="test",parent:span.parentId ? key(span.parentId) : undefined,edge:exact ? edge : undefined,children:[]});
  }
  function finish() {
    const paths:NonNullable<ArchitectureGraph["runtimePaths"]>=[];
    const seen=new Map<string,number>();
    const queue:{node:Span; parent:number}[]=[];
    for(const node of nodes.values()) {
      if (!node.edge) continue;
      if (!node.parent) {
        if (["handles","schedules","delivers_to"].includes(node.edge.type)) queue.push({node,parent:-1});
        continue;
      }
      const parent=nodes.get(node.parent);
      if (parent?.edge?.to===node.edge.from) parent.children.push(node);
    }
    // Missing parents, broken links and cycles cannot be reached from a root.
    for (const {node,parent} of queue) {
      const edge=node.edge!.id;
      const key=parent+"/"+edge;
      let id=seen.get(key);
      if (id===undefined) {
        id=paths.length;
        seen.set(key,id);
        paths.push({parent,edge,count:0,test:parent===-1 && node.test || undefined});
      }
      if (!node.test) delete paths[id].test;
      paths[id].count++;
      for(const child of node.children) queue.push({node:child,parent:id});
    }
    return paths.length ? paths : undefined;
  }
  return {record,finish};
}
