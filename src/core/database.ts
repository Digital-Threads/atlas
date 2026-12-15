import type { CatalogIndex, Item, Relation } from "./impact.js";
import type { GraphEdge, GraphNode } from "./types.js";

const text=(v:unknown)=>typeof v==="string" && v ? v : undefined;
const names=(v:unknown):string[]|undefined=>Array.isArray(v)?v.filter((s):s is string=>typeof s==="string" && !!s):undefined;
const flag=(v:unknown)=>v===true || v==="true" ? true : v===false || v==="false" ? false : undefined;

// Keep a small allowlist in the offline catalog. Never copy SQL statements,
// default expressions, configuration or the entire metadata bag into the UI.
export interface StorageFacts {
  name?:string; schema?:string; model?:string; property?:string; type?:string;
  primary?:boolean; nullable?:boolean; unique?:boolean; kind?:string; columns?:string[];
  operation?:boolean;
}
export function storageFacts(node:GraphNode):StorageFacts|undefined {
  const m=node.metadata ?? {};
  switch(node.type) {
    case "table": return {name:text(m.databaseName) ?? node.name,schema:text(m.schema),model:text(m.model)};
    case "column": return {name:text(m.databaseName) ?? node.name,property:text(m.property) ?? node.name,
      type:text(m.type) ?? text(m.dataType), primary:flag(m.primaryKey), nullable:flag(m.nullable ?? m.allowNull), unique:flag(m.unique)};
    case "index": case "constraint": return {name:node.name,columns:names(m.columns),kind:text(m.kind),unique:flag(m.unique),type:text(m.type)};
    case "method": if(m.databaseOperation===true) return {operation:true};
  }
}

export function referenceFacts(edge:GraphEdge) {
  if(edge.type!=="references") return;
  const m=edge.metadata ?? {};
  if(!m.sourceColumns && !m.targetColumns && !m.associationOnly) return;
  return {source:names(m.sourceColumns), target:names(m.targetColumns), association:m.associationOnly===true,
    orm:text(m.orm),name:text(m.constraint),onDelete:text(m.onDelete),onUpdate:text(m.onUpdate),property:text(m.property ?? m.field)};
}

export interface Field {
  item:Item; definitions?:Item[]; name:string; property?:string; type?:string;
  nullable?:boolean; primary:boolean; unique:boolean;
}
export interface TableKey {
  item:Item; name:string; columns:string[]; kind?:string; unique?:boolean; type?:string;
}
export interface TableLink {
  id:string; from:string; to:string; source:string[]; target:string[];
  kind:"fk"|"association"|"incomplete"; name?:string; orm?:string; property?:string;
  onDelete?:string; onUpdate?:string;
}
export interface TableInfo {
  item:Item; name:string; schema?:string; database?:string; model?:string;
  columns:Field[]; keys:TableKey[]; indexes:TableKey[]; links:TableLink[];
}

function parents(index:CatalogIndex,id:string) {
  return (index.incoming.get(id) ?? []).flatMap(edge=>edge.type==="contains"?index.nodes.get(edge.from)??[]:[]);
}

export function indexDatabase(index:CatalogIndex,project?:string):Map<string,TableInfo> {
  const tables=new Map<string,TableInfo>();
  const aliases=new Map<string,Map<string,string>>();
  const references:Relation[]=[];
  const physical=(id:string,columns?:string[])=>columns?.map(c=>aliases.get(id)?.get(c) ?? c) ?? [];
  for(const item of index.nodes.values()) {
    if(item.type!=="table" || (project && item.project!==project)) continue;
    const owners=parents(index,item.id);
    const schema=owners.find(n=>n.type==="schema");
    const database=(schema?parents(index,schema.id):owners).find(n=>n.type==="database");
    const table:TableInfo={item,name:item.storage?.name ?? item.label,model:item.storage?.model,
      schema:schema?.label ?? item.storage?.schema,database:database?.label,columns:[],keys:[],indexes:[],links:[]};
    tables.set(item.id,table);
    const fields=new Map<string,string>();
    aliases.set(item.id,fields);
    const children=index.outgoing.get(item.id) ?? [];
    // One physical field can have both an ORM declaration and SQL evidence.
    // Resolve only within this table and keep the exact, case-sensitive names.
    const definitions=new Map<string,Map<string,Item>>();
    for(const edge of children) {
      if(edge.type==="references") references.push(edge);
      if(edge.type!=="has_column") continue;
      const node=index.nodes.get(edge.to);
      if(node?.type!=="column") continue;
      const m=node.storage;
      const name=m?.name ?? node.label;
      if(m?.property) fields.set(m.property,name);
      const sources=definitions.get(name) ?? new Map<string,Item>();
      sources.set(node.id,node);
      definitions.set(name,sources);
    }
    for(const [name,sources] of definitions) {
      const all=[...sources.values()];
      const node=all.find(n=>n.file?.toLowerCase().endsWith(".sql")) ?? all[0];
      const property=all.find(n=>n.storage?.property && n.storage.property!==name)?.storage?.property;
      const nullable=new Set(all.flatMap(n=>n.storage?.nullable ?? []));
      table.columns.push({item:node,definitions:all.length>1 ? all : undefined,name,
        property:property ?? node.storage?.property,type:node.storage?.type ?? all.find(n=>n.storage?.type)?.storage?.type,
        nullable:nullable.size===1 ? [...nullable][0] : undefined,
        primary:all.some(n=>n.storage?.primary),unique:all.some(n=>n.storage?.unique)});
    }
    const addKey=(node:Item|undefined,kind:"index"|"constraint")=>{
      if(!node || node.type!==kind) return;
      const m=node.storage;
      const info={item:node,name:m?.name ?? node.label,kind:m?.kind,unique:m?.unique,type:m?.type,
        columns:physical(item.id,m?.columns)};
      (kind==="index"?table.indexes:table.keys).push(info);
    };
    for(const edge of children) if(edge.type==="contains") addKey(index.nodes.get(edge.to),"constraint");
    for(const edge of index.incoming.get(item.id) ?? []) if(edge.type==="indexes") addKey(index.nodes.get(edge.from),"index");
    const pk=new Set(table.keys.filter(k=>k.kind==="primary_key" || k.kind==="id").flatMap(k=>k.columns));
    for(const col of table.columns) {
      if(pk.has(col.name)) col.primary=true;
      if(col.primary) col.nullable=false;
    }
  }
  // Resolve mapped names after all tables are known. An ORM collection or
  // an entity -> table binding is not a second foreign key.
  for(const edge of references) {
    const from=tables.get(edge.from),to=tables.get(edge.to);
    if(!from || !to) continue;
    const m=edge.reference;
    const source=physical(edge.from,m?.source),target=physical(edge.to,m?.target);
    const link:TableLink={id:edge.id,from:edge.from,to:edge.to,source,target,
      kind:m?.association?"association":source.length && source.length===target.length?"fk":"incomplete",
      name:m?.name,orm:m?.orm,property:m?.property,onDelete:m?.onDelete,onUpdate:m?.onUpdate};
    from.links.push(link);
    if(from!==to) to.links.push(link);
  }
  return tables;
}

export interface TableAccess {
  item:Item; type:"reads"|"writes"; lines?:number[]; inferred:boolean; operation?:string;
}
export function tableAccess(index:CatalogIndex,id:string) {
  const accesses:TableAccess[]=[];
  for(const edge of index.incoming.get(id) ?? []) {
    if(edge.type!=="reads" && edge.type!=="writes") continue;
    const item=index.nodes.get(edge.from);
    if(!item) continue;
    // An ORM operation may be a synthetic method. Only use evidence from its
    // actual callers and keep the operation's inference status visible.
    const calls=item.storage?.operation || edge.viaOrm ? (index.incoming.get(item.id) ?? []).filter(e=>e.type==="calls") : [];
    if(!calls.length) accesses.push({item,type:edge.type,lines:edge.lines,inferred:!!edge.inferred});
    for(const call of calls) {
      const caller=index.nodes.get(call.from);
      if(caller) accesses.push({item:caller,type:edge.type,lines:call.lines,
        inferred:!!(edge.inferred || call.inferred),operation:item.label});
    }
  }
  return accesses;
}
