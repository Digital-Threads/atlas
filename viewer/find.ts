import type { Item } from "../src/core/impact";
import { rankNodes } from "../src/core/search";
import { matchRequestRoutes, type RequestIndex } from "../src/core/request-flow";

// Only the path is useful in a source viewer. Never put pasted query strings,
// credentials or fragments from an HTTP URL in the local navigation history.
export function cleanSearch(value:string) {
  const match=value.match(/^\s*((?:GET|HEAD|POST|PUT|DELETE|PATCH|OPTIONS|ALL)\s+)?(https?:\/\/[^\s/?#]*|(?=\/))([^?#\s]*)(?:[?#].*)?\s*$/i);
  if (!match) return value;
  return (match[1] ?? "")+(match[3] || "/");
}

export function address(value:string) {
  const path=cleanSearch(value).trim().toLowerCase().match(/^(?:(get|post|delete|patch|put|head|options|all)\s+)?(\/\S*)$/);
  if (!path) return;
  const parts=path[2].replace(/\/$/,"").split("/");
  return (label:string) => {
    const [method,route]=label.toLowerCase().split(" ");
    if (!route || !route.startsWith("/") || (path[1] && method!==path[1] && method!=="all")) return 0;
    const pattern=route.replace(/\/$/,"").split("/");
    if (pattern.length!==parts.length) return 0;
    let score=method==="all" ? 1 : 2;
    for(let i=1;i<parts.length;i++) {
      if (parts[i]===pattern[i]) score++;
      else if (!parts[i] || !/^:[a-z0-9_]+$/i.test(pattern[i])) return 0;
    }
    return score;
  };
}

// Matching a concrete URL to a Nest parameter is a discovery hint. It never
// changes operation identities, graph edges, MCP resolution or service binding.
export function findItems(items:Item[],query:string,extra?:(item:Item)=>string) {
  const text=cleanSearch(query).trim();
  const match=address(text);
  const ranked=rankNodes(items,text,n=>n,{},item=>item.grpc ? item.grpc.service+"."+item.grpc.rpc : extra?.(item) ?? "");
  if (match) {
    const routes=items.flatMap(node=>{
      const score=node.type==="route" ? match(node.label) : 0;
      return score ? [{node,score}] : [];
    }).sort((a,b)=>b.score-a.score);
    const ids=new Set(routes.map(hit=>hit.node.id));
    return [...routes,...ranked.filter(hit=>!ids.has(hit.node.id))].map(hit=>hit.node);
  }
  const terms=text.toLowerCase().split(/\s+/);
  if(terms.length===1 || !text) {
    // For a feature name the owning module and controller are often the
    // most useful starting points, even when the table has an exact match.
    const priority=(hit:typeof ranked[number])=>hit.exactId ? 200 :
      hit.node.type==="module" && hit.matches.includes("metadata") ? Math.max(82,hit.score) :
      hit.node.type==="controller" && hit.score>=80 ? Math.max(81,hit.score) : hit.score;
    return ranked.sort((a,b)=>priority(b)-priority(a)).map(hit=>hit.node);
  }
  const seen=new Set(ranked.map(hit=>hit.node.id));
  const combined=items.filter(item=>{
    if (seen.has(item.id)) return false;
    const fields=[item.project,item.app,item.label,item.file,extra?.(item)].join("\n").toLowerCase();
    return terms.every(t=>fields.includes(t));
  });
  const priority=(n:Item)=>{
    const label=n.label.toLowerCase();
    if (terms.includes(label)) return 4;
    if (n.type==="module" && terms.some(t=>label===t+"module")) return 5;
    if (terms.some(t=>label.includes(t))) return n.type==="module" ? 3 : 2;
    return n.type==="module" ? 1 : 0;
  };
  return [...ranked.map(hit=>hit.node),...combined.sort((a,b)=>priority(b)-priority(a))];
}

export function findRoutes(index:RequestIndex,query:string,app?:string|null) {
  const text=cleanSearch(query);
  const match=address(text);
  const result=matchRequestRoutes(index,text,app);
  if (!match) return result;
  const paths=index.routes.filter(r=>app===undefined || (r.app?.id ?? null)===app)
    .map(route=>({route,score:match(route.label)})).filter(r=>r.score>0).sort((a,b)=>b.score-a.score);
  if(!paths.length) return result;
  const ids=new Set(paths.map(r=>r.route.id));
  return {exact:paths.map(r=>r.route),related:result.related.filter(r=>!ids.has(r.id))};
}
