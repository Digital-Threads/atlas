import type { english } from "./messages";
import { useEffect } from "react";

// Browser Back can return to a newly mounted panel after lazy data loading.
// Keep positions in the current session history entry, never in a shared URL.
const panels = [".lib-content",".lib-detail",".topo-panel",".topology",".journey-panel",".journey",
  ".data-list",".data-detail",".data-side",".db-panel",".db-screen",".ops-compare-body",".lib-tabs",".lib-top",".project-board",".project-map aside",".project-map"];
const controls = "button,select,input,summary,[role=button]";
type Cursor = {revision:string; positions:number[]; control?:{panel:number;index:number}; result?:string; limit?:number; rows?:number; tableBatch?:number};

export function rememberCatalog() {
  const root=document.querySelector<HTMLElement>(".lib[data-snapshot]");
  if (!root?.dataset.snapshot) return;
  const cursor:Cursor={revision:root.dataset.snapshot,positions:[]};
  panels.forEach((selector,i)=>{
    const panel=root.querySelector(selector);
    cursor.positions.push(panel?.scrollTop ?? 0);
    if (panel && !cursor.control && panel.contains(document.activeElement)) {
      const index=Array.from(panel.querySelectorAll(controls)).findIndex(e=>e===document.activeElement);
      if(index!==-1) cursor.control={panel:i,index};
    }
  });
  cursor.result=document.activeElement?.closest<HTMLElement>(".lib-results [data-id]")?.dataset.id;
  cursor.rows=Number(root.querySelector<HTMLElement>(".data-list[data-rows],.ops-compare-body[data-rows]")?.dataset.rows) || undefined;
  cursor.tableBatch=Number(root.querySelector<HTMLElement>(".db-panel .table-requests")?.dataset.batch) || undefined;
  cursor.limit=Number(root.querySelector<HTMLElement>(".lib-results")?.dataset.limit) || undefined;
  history.replaceState({...history.state,cursor},"");
}

function readCursor():Cursor|undefined {
  const cursor=history.state?.cursor;
  return cursor?.revision===window.__ATLAS_FLOW__?.snapshot && Array.isArray(cursor?.positions) ? cursor : undefined;
}

export function restoredRows() {
  return readCursor()?.rows ?? 40;
}

// Only create a return link for in-app transitions. A pasted URL never
// infers a parent from arbitrary history entries or from the query string.
export type Origin={back:keyof typeof english; title:string; inspect?:boolean};
type Trail=Origin & {revision:string; distance:number; fragment:string};
export function readTrail():Trail|undefined {
  const trail=history.state?.trail;
  return trail && trail.revision===window.__ATLAS_FLOW__?.snapshot ? trail : undefined;
}
export function trailState(origin:Origin|undefined, keep:boolean, replace:boolean) {
  if(origin && !replace) return {...origin,fragment:location.hash,revision:window.__ATLAS_FLOW__?.snapshot,distance:1};
  const prior=keep && readTrail();
  return prior ? {...prior,distance:prior.distance+(replace?0:1)} : undefined;
}

export function returnToOrigin(trail:Trail) {
  if(trail.distance<history.length) history.go(-trail.distance);
  // After a long investigation the browser can evict the original entry.
  else if(trail.fragment) location.hash=trail.fragment;
}

export function tableBatch() {
  return readCursor()?.tableBatch;
}

// Revisiting a recent object changes its rank. Preserve the order the user
// was reading for this history entry, but never resurrect removed entries.
export function recentOrder(recent:string[]):string[] {
  const prior:string[] | undefined=history.state?.recentOrder;
  return prior ? [...prior.filter(id=>recent.includes(id)),...recent.filter(id=>!prior.includes(id))] : recent;
}

export function keepRecentOrder(recent:string[]) {
  history.replaceState({...history.state,recentOrder:recentOrder(recent)},"");
}

// A detail can be reloaded or followed through several related objects. Keep
// its originating list separate from the detail's own Back/Forward position.
export function listHistory(current:URLSearchParams,next:URLSearchParams) {
  if(!["modules","code","flows","saved"].includes(next.get("tab") ?? "") ||
    ["tab","type","app","project","section","query","mode"].some(k=>current.get(k)!==next.get(k))) return {};
  if(!current.has("id") && !next.has("id")) return {};
  const cursor=readCursor();
  const list=cursor?.result ? cursor : history.state?.list;
  if(!list?.limit || list.revision!==window.__ATLAS_FLOW__?.snapshot) return {};
  const recentOrder=history.state?.recentOrder;
  return next.has("id") ? {list,recentOrder} : {cursor:list,recentOrder};
}

export function resultLimit() {
  const list=history.state?.list;
  return readCursor()?.limit ?? (list?.revision===window.__ATLAS_FLOW__?.snapshot ? list?.limit : undefined) ?? 50;
}

export function useCatalogReturn(page:object) {
  useEffect(()=>{
    const cursor=readCursor();
    if (!cursor) return;
    const initial=document.activeElement;
    const frame=requestAnimationFrame(()=>{
      // Don't take focus back from a control the user already started using.
      if(document.activeElement!==initial && document.activeElement?.matches(controls)) return;
      const root=document.querySelector(".lib");
      if(!root) return;
      panels.forEach((selector,i)=>{
        const panel=root.querySelector(selector);
        if (!panel) return;
        // Returning from a source line on a phone must reveal the selected
        // step again, even if opening that line scrolled the diagram away.
        if(selector===".journey" && panel.clientWidth<=760) {
          panel.querySelector<HTMLElement>(".journey-scene")?.scrollIntoView({block:"nearest"});
          return;
        }
        panel.scrollTop=cursor.positions[i] ?? 0;
        if(selector===".lib-content" && cursor.result) {
          const row=panel.querySelector<HTMLElement>('.lib-results [data-id="'+CSS.escape(cursor.result)+'"]');
          // Filtering or removing a bookmark may have removed the original row.
          const target=row ?? panel.querySelector<HTMLElement>(".catalog-filter input");
          if(target?.getClientRects().length) {
            target.focus({preventScroll:true});
            const rect=target.getBoundingClientRect(),box=panel.getBoundingClientRect();
            if(rect.top<box.top || rect.bottom>box.bottom) target.scrollIntoView({block:"nearest"});
          }
        } else if(cursor.control?.panel===i) {
          const element=panel.querySelectorAll<HTMLElement>(controls)[cursor.control.index];
          if (element?.getClientRects().length) element.focus({preventScroll:true});
        }
      });
    });
    return ()=>cancelAnimationFrame(frame);
  },[page]);
}
