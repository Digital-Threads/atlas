import { msg } from "./i18n";
import { useMemo, useState } from "react";
import type { CatalogIndex, Item } from "../src/core/impact";
import { Icon } from "./icon";
import { Button, Dialog, IconButton, Select } from "./ui";
import { kinds } from "./labels";

function locationLabel(item:Item) {
  const project=item.project;
  const file=project && item.file?.startsWith(project+"/") ? item.file.slice(project.length+1) : item.file;
  return [project,item.app!==project && item.app,file,item.line && "L"+item.line].filter(Boolean).join(" · ") || item.id;
}

export function PointSearch({catalog,title,choose,close,initialProject}:{
  catalog:CatalogIndex; title:string; initialProject?:string; choose:(id:string)=>void; close:()=>void;
}) {
  const [text,setText]=useState("");
  const [type,setType]=useState("");
  const [project,setProject]=useState(initialProject??"");
  const [limit,setLimit]=useState(35);
  const all=useMemo(()=>Array.from(catalog.nodes.values()),[catalog]);
  const scopes=useMemo(()=>[...new Set(all.flatMap(n=>n.project?[n.project]:[]))].sort(),[all]);
  const types=useMemo(()=>[...new Set(all.map(n=>n.type))].sort((a,b)=>(kinds[a]??a).localeCompare(kinds[b]??b)),[all]);
  const list=useMemo(()=>{
    const term=text.trim().toLowerCase();
    const buckets:Item[][]=[[],[],[],[],[]];
    for(const n of all) {
      if((type && n.type!==type) || (project && n.project!==project)) continue;
      const name=n.label.toLowerCase();
      const rank=!term ? (n.type==="route"?1:n.type==="method"?2:n.type==="table"?3:4)
        : n.id.toLowerCase()===term ? 0 : name===term ? 1
        : n.type==="route" && name.endsWith(" "+term) ? 2 : name.includes(term) ? 3
        : [n.file,n.project,n.id,n.app].some(v=>v?.toLowerCase().includes(term)) ? 4 : -1;
      if(rank>=0) buckets[rank].push(n);
    }
    return buckets.flat();
  },[all,type,project,text]);
  const ambiguous=!!list[0] && text.trim()!==list[0].id &&
    list.some((n,i)=>i>0 && n.label.toLowerCase()===list[0].label.toLowerCase());
  return <Dialog title={title} close={close} className="point-search">
    <div className="point-box" onKeyDown={e=>{
      if(e.key!=="ArrowDown" && e.key!=="ArrowUp") return;
      const el=e.target as HTMLElement;
      if(el instanceof HTMLSelectElement) return;
      const group=e.currentTarget;
      const choices=[...group.querySelectorAll<HTMLElement>("input, .point-list button")];
      const index=choices.indexOf(el);
      if(index<0) return;
      e.preventDefault();
      choices[index+(e.key==="ArrowDown"?1:-1)]?.focus();
    }}>
      <div className="point-row"><h2>{title}</h2><IconButton name="close" label={msg("Закрыть выбор точки")} onClick={close}/></div>
      <label><Icon name="search"/><input type="search" data-initial-focus aria-label={msg("Найти объект")} placeholder={msg("Имя, маршрут, файл или ID")}
        value={text} onChange={e=>{setText(e.target.value);setLimit(35);}}
        onKeyDown={e=>{
          if(e.key==="Enter" && list[0]) {
            e.preventDefault();
            e.stopPropagation();
            if(!ambiguous) choose(list[0].id);
            else e.currentTarget.closest(".point-box")?.querySelector<HTMLButtonElement>(".point-list button")?.focus();
          }
        }}/></label>
      <div className="point-row">
        {scopes.length>1 && <Select label={msg("Проект точки")} value={project} onChange={e=>{setProject(e.target.value);setLimit(35);}}>
          <option value="">{msg("Все проекты")}</option>{scopes.map(p=><option key={p} value={p}>{p}</option>)}
        </Select>}
        <Select label={msg("Тип точки")} value={type} onChange={e=>{setType(e.target.value);setLimit(35);}}>
          <option value="">{msg("Все типы")}</option>{types.map(t=><option key={t} value={t}>{kinds[t]??t}</option>)}
        </Select>
        <small role="status">{Math.min(limit,list.length)}{" "+msg("из")+" "}{list.length}</small>
      </div>
      {ambiguous && !!text.trim() && <small role="status">{msg("Есть одноимённые объекты. Выберите по проекту или файлу.")}</small>}
      <div className="point-list" key={text+type+project}>
        {!list.length && <Button variant="link" onClick={()=>{setText("");setProject("");setType("");}}>{msg("Ничего не найдено · Сбросить")}</Button>}
        {list.slice(0,limit).map(n=><Button key={n.id} className="lib-row" onClick={()=>choose(n.id)}>
          <span className="lib-type">{kinds[n.type]??n.type}</span>
          <span>{n.label}<small>{locationLabel(n)}</small></span><Icon name="right"/>
        </Button>)}
        {list.length>limit && <Button variant="link" onClick={()=>setLimit(limit+50)}>{msg("Показать ещё")}</Button>}
      </div>
    </div>
  </Dialog>;
}
