import type { CatalogIndex, Item, Relation } from "./impact.js";

export interface DeliveryPoint {
  edge: Relation;
  item: Item;
}

export function deliveryPoints(catalog:CatalogIndex,channel:Item,job?:string) {
  const senders:DeliveryPoint[]=[];
  const handlers:DeliveryPoint[]=[];
  const jobs=new Set<string>();
  const collect=(edge:Relation,id:string,list:DeliveryPoint[])=>{
    if (edge.job && edge.job!=="any") jobs.add(edge.job);
    if (job && edge.job!==job && edge.job!=="any") return;
    const item=catalog.nodes.get(id);
    if (item) list.push({edge,item});
  };
  for(const edge of catalog.incoming.get(channel.id) ?? []) {
    if (["publishes_to","enqueues","schedules","triggers"].includes(edge.type)) collect(edge,edge.from,senders);
  }
  for(const edge of catalog.outgoing.get(channel.id) ?? []) {
    if (edge.type==="delivers_to") collect(edge,edge.to,handlers);
  }
  return {senders,handlers,jobs:[...jobs].sort()};
}
