import { getImpact, type CatalogIndex, type Item, type Relation } from "./impact.js";

export function parentFolder(catalog:CatalogIndex,item:Item) {
  for(const edge of catalog.incoming.get(item.id) ?? []) {
    if (edge.type!=="contains") continue;
    const parent=catalog.nodes.get(edge.from);
    if (parent && parent.project===item.project && (parent.type==="folder" || parent.type==="project")) return parent;
  }
}

export function folderContents(catalog:CatalogIndex,folder:Item) {
  return (catalog.outgoing.get(folder.id) ?? []).flatMap(edge=>{
    if (edge.type!=="contains") return [];
    const child=catalog.nodes.get(edge.to);
    return child && child.project===folder.project && (child.type==="file" || child.type==="folder") ? [child] : [];
  }).sort((a,b)=>Number(b.type==="folder")-Number(a.type==="folder") || a.label.localeCompare(b.label));
}

const entries=new Set(["route","graphql_operation","scheduled_job","processor","unresolved_operation"]);
export function fileContext(catalog:CatalogIndex,file:Item) {
  const unique=(items:Item[])=>[...new Map(items.map(item=>[item.id,item])).values()];
  const follow=(nodes:Item[],type:Relation["type"],reverse=false)=>{
    const result:Item[]=[];
    for (const node of nodes) {
      for (const edge of (reverse ? catalog.incoming : catalog.outgoing).get(node.id) ?? []) {
        if (edge.type!==type) continue;
        const peer=catalog.nodes.get(reverse ? edge.from : edge.to);
        if (peer) result.push(peer);
      }
    }
    return unique(result);
  };
  const declarations=follow([file],"declares");
  const methods=follow(declarations,"has_method");
  const callers=new Map<string,{caller:Item;target:Item;lines:number[]}>();
  for (const target of [...declarations,...methods]) {
    for (const edge of catalog.incoming.get(target.id) ?? []) {
      if (edge.type!=="calls") continue;
      const caller=catalog.nodes.get(edge.from);
      if (caller) callers.set(edge.id,{caller,target,lines:edge.lines ?? []});
    }
  }
  // File impact also includes transitive imports. Only traverse declarations
  // for entry points. Imports alone must never imply a request or a call.
  const impact=getImpact(catalog,file.id);
  const processes=unique(impact.paths.flatMap(path=>{
    const start=path.path.at(-2);
    return entries.has(path.source.type) && declarations.some(n=>n.id===start) ? [path.source] : [];
  }));
  return {declarations,methods,callers:[...callers.values()],processes,warnings:impact.warnings,
    imports:follow([file],"imports"),importers:follow([file],"imports",true)};
}
