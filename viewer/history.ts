import { useEffect } from "react";

// Browser Back can return to a newly mounted panel after lazy data loading.
// Keep positions in the current session history entry, never in a shared URL.
const panels = [".lib-content",".lib-detail",".topo-panel",".topology",".journey-panel",".journey",
  ".data-list",".data-detail",".data-side",".db-panel",".db-screen",".ops-compare-body",".lib-tabs",".lib-top"];
const controls = "button,select,input,summary,[role=button]";
type Cursor = {revision:string; positions:number[]; control?:{panel:number;index:number}; limit?:number};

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
  cursor.limit=Number(root.querySelector<HTMLElement>(".lib-results")?.dataset.limit) || undefined;
  history.replaceState({...history.state,cursor},"");
}

function readCursor():Cursor|undefined {
  const cursor=history.state?.cursor;
  return cursor?.revision===window.__ATLAS_FLOW__?.snapshot && Array.isArray(cursor?.positions) ? cursor : undefined;
}

export function resultLimit() {
  return readCursor()?.limit ?? 50;
}

export function useCatalogReturn(page:object) {
  useEffect(()=>{
    const cursor=readCursor();
    if (!cursor) return;
    const frame=requestAnimationFrame(()=>{
      const root=document.querySelector(".lib");
      if(!root) return;
      panels.forEach((selector,i)=>{
        const panel=root.querySelector(selector);
        if (!panel) return;
        panel.scrollTop=cursor.positions[i] ?? 0;
        if(cursor.control?.panel===i) {
          const element=panel.querySelectorAll<HTMLElement>(controls)[cursor.control.index];
          if (element?.getClientRects().length) element.focus({preventScroll:true});
        }
      });
    });
    return ()=>cancelAnimationFrame(frame);
  },[page]);
}
