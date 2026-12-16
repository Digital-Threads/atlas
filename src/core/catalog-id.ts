import type { Item } from "./impact.js";

// Most edge IDs repeat two node identifiers. Use the short form only when
// reconstruction gives the exact original ID. Custom labels stay verbatim.
export function catalogEdgeId(nodes:Item[]) {
  const encoded:string[]=[];
  function part(i:number,prefix:string) {
    return encoded[i] ??= encodeURIComponent(nodes[i].id.slice(prefix.length).replace(/[\\|]/g,"\\$&"));
  }
  return (from:number,to:number,type:string) => {
    const project=nodes[from].project;
    if (project!==nodes[to].project || !/^\w+$/.test(type)) return;
    const prefix=project ? project+"::" : "";
    if (prefix && (!nodes[from].id.startsWith(prefix) || !nodes[to].id.startsWith(prefix))) return;
    return prefix+"edge:"+part(from,prefix)+"%7C"+type+"%7C"+part(to,prefix)+"%7C";
  };
}
