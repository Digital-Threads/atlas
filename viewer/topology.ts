import { msg } from "./i18n";
import type { CatalogIndex, Item, Relation } from "../src/core/impact";
import type { WorkspaceLink, WorkspaceSnapshot } from "../src/core/types";
import { kinds, protocols, relations } from "./labels";

export interface Connection {
  id: string;
  incoming: boolean;
  group: string;
  peer: string;
  kind: string;
  caption: string;
  uncertain: boolean;
  link?: WorkspaceLink;
  item?: Item;
  edge?: Relation;
}

export function serviceTitle(link:WorkspaceLink) {
  const apps=link.applications;
  if (!apps) return link.source+" → "+(link.destination ?? link.client);
  if(apps.fromApps)return apps.fromApps.join(", ")+" → "+apps.to;
  return apps.from===apps.to ? (msg("Внутри")+" ")+apps.from : apps.from+" → "+apps.to;
}

export function callSite(link:WorkspaceLink) {
  return link.site.file.split("/").at(-1)+(link.site.startLine ? " · L"+link.site.startLine : "");
}

export function involvesProject(link:WorkspaceLink,project:string) {
  return link.source===project || (link.destination===project && link.status!=="external");
}

// An incoming callback and an outgoing request are separate groups even when
// the two endpoints coincide. A group is for display only, never a new edge.
export function serviceLinks(workspace: WorkspaceSnapshot, focus: string): Connection[] {
  return workspace.links.filter(l => involvesProject(l,focus)).map(link => {
    const incoming = link.source !== focus;
    const peer = incoming ? link.source : link.destination;
    const apps=link.applications;
    return {
      id:link.id, incoming, peer:apps?.to ?? peer ?? link.client, link,
      group:apps ? ["apps",apps.fromApps?.join(",")??apps.from,apps.to,link.status].join(":") :
        [incoming ? "in" : "out", link.status, peer ?? link.client].join(":"),
      kind:protocols[link.protocol], caption:link.channel?.group ?? link.operation, uncertain:link.status !== "linked",
    };
  });
}

export function objectLinks(catalog: CatalogIndex, focus:string) {
  const result: Connection[] = [];
  for (const incoming of [false,true]) {
    const edges = (incoming ? catalog.incoming : catalog.outgoing).get(focus) ?? [];
    for (const edge of edges) {
      if (incoming && edge.from === focus) continue;
      const item = catalog.nodes.get(incoming ? edge.from : edge.to);
      if (!item) continue;
      const kind = relations[edge.type] ?? edge.type;
      result.push({id:edge.id, group:(incoming ? "in:" : "out:") + edge.type,
        incoming, item, edge, kind, peer:item.label, caption:kinds[item.type] ?? item.type, uncertain:!!edge.inferred});
    }
  }
  return result;
}

export function groupsOf(links:Connection[]) {
  const groups = new Map<string,Connection[]>();
  for (const link of links) {
    const group = groups.get(link.group) ?? [];
    group.push(link);
    groups.set(link.group,group);
  }
  // Keep confirmed and ambiguous calls for the same pair side by side,
  // even when the two callers occur far apart in the file list.
  if (!links.some(l=>l.link?.applications)) return groups;
  const pairs=new Map<string,Connection[][]>();
  for (const group of groups.values()) {
    const apps=group[0].link?.applications;
    const key=apps ? ["apps",apps.fromApps?.join(",")??apps.from,apps.to].join(":") : group[0].group;
    const pair=pairs.get(key) ?? [];
    pair.push(group);
    pairs.set(key,pair);
  }
  return new Map([...pairs.values()].flat().map(group=>[group[0].group,group]));
}

// Bound drawing work on high-degree nodes. The full text list can select
// any connection. Keep the window containing the selection in the scene.
export function neighborhood(groups:Map<string,Connection[]>, expanded:string | undefined, pick:Connection | undefined, capacity:number) {
  const entries = [...groups.values()].flatMap(group => group[0].group === expanded
    ? group.map(link => [link]) : [group]);
  const visible = [true,false].flatMap(incoming => {
    const peers = entries.filter(group => group[0].incoming === incoming);
    const pos = peers.findIndex(group => pick && group.includes(pick));
    const offset = Math.max(0,Math.min(pos - Math.floor((capacity-1)/2), peers.length - capacity));
    const shown = peers.slice(offset,offset+capacity);
    return shown.map((group, i) => {
      const first = group[0];
      const aggregate = group.length > 1;
      const kinds = [...new Set(group.map(l => l.kind))];
      return {
        incoming, group, slot:i - (shown.length - 1) / 2,
        title:aggregate && first.item ? first.kind : first.peer,
        caption:aggregate && first.link?.applications ? (first.uncertain ? msg("Проверить") : msg("Найдено")) :
          aggregate ? (first.link ? kinds.join(" · ") : msg("Объекты")) : first.caption,
        label:kinds.length > 1 ? "×" + group.length : first.kind,
        uncertain:group.some(l => l.uncertain),
      };
    });
  });
  const current = entries.findIndex(group=>pick && group.includes(pick));
  const firstHidden = [...entries.slice(current+1),...entries.slice(0,current+1)]
    .find(group => !visible.some(v=>v.group===group));
  return {visible,total:entries.length,firstHidden:firstHidden?.[0]};
}
