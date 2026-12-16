import { msg } from "./i18n";
import { useMemo, useState } from "react";
import type { TableInfo } from "../src/core/database";
import { Button, Dialog, IconButton, Select } from "./ui";
import { Icon } from "./icon";

export const qualified=(t:TableInfo)=>[t.schema,t.name].filter(Boolean).join(".");
const sourceLabel=(name:string|undefined)=>name==="SQL database"?"SQL":name;
export const origin=(t:TableInfo)=>[t.item.project,sourceLabel(t.database),t.schema].filter(Boolean).join(" · ") || msg("Источник не указан");
export const spokenTable=(t:TableInfo)=>[qualified(t),t.item.project,sourceLabel(t.database)].filter(Boolean).join(" · ");
const unique=(values:(string|undefined)[])=>[...new Set(values.filter((v):v is string=>!!v))].sort();

export function TablePicker({tables,project,close,onPick}:{
  tables:TableInfo[]; project?:string; close:()=>void; onPick:(table:TableInfo,project?:string)=>void;
}) {
  const [scope,setScope]=useState(project??"");
  const [database,setDatabase]=useState("");
  const [schema,setSchema]=useState("");
  const [text,setText]=useState("");
  const [limit,setLimit]=useState(40);
  const projects=unique(tables.map(t=>t.item.project));
  const scoped=tables.filter(t=>!scope || t.item.project===scope);
  const sources=unique(scoped.map(t=>t.database));
  const db=scoped.filter(t=>!database || t.database===database);
  const schemas=unique(db.map(t=>t.schema));
  const term=text.trim().toLowerCase();
  const results=useMemo(()=>{
    const exact:TableInfo[]=[], partial:TableInfo[]=[], byField:TableInfo[]=[];
    for(const t of tables) {
      if((scope && t.item.project!==scope) || (database && t.database!==database) || (schema && t.schema!==schema)) continue;
      const names=[t.name,t.item.id,t.model,qualified(t)].map(v=>v?.toLowerCase());
      if(names.includes(term)) exact.push(t);
      else if(!term || names.some(v=>v?.includes(term))) partial.push(t);
      else if(t.columns.some(c=>[c.name,c.property].some(name=>name?.toLowerCase().includes(term)))) byField.push(t);
    }
    return [...exact,...partial,...byField];
  },[tables,term,scope,database,schema]);
  const pick=(t:TableInfo)=>onPick(t,scope||undefined);
  return <Dialog title={msg("Таблицы")} close={close} className="point-search db-picker">
    <div className="point-box" onKeyDown={e=>{
      if(!["ArrowDown","ArrowUp"].includes(e.key) || e.target instanceof HTMLSelectElement) return;
      const choices=[...e.currentTarget.querySelectorAll<HTMLElement>("input, .point-list button")];
      const i=choices.indexOf(e.target as HTMLElement);
      if(i<0) return;
      e.preventDefault();
      choices[i+(e.key==="ArrowDown"?1:-1)]?.focus();
    }}>
      <div className="point-row"><h2>{msg("Таблицы")}</h2><small role="status">{results.length}{" "+msg("из")+" "}{tables.length}
        {term && results.length===1 && <span className="sr-only">. {spokenTable(results[0])}</span>}</small>
        <IconButton name="close" label={msg("Закрыть каталог")} onClick={close}/></div>
      <label><Icon name="search"/><input data-initial-focus type="search" placeholder={msg("Таблица, модель или поле")} aria-label={msg("Найти таблицу")}
        value={text} onChange={e=>{setText(e.target.value);setLimit(40);}} onKeyDown={e=>{
          if(e.key!=="Enter" || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if(results.length===1 || results[0]?.item.id===text.trim()) pick(results[0]);
          else e.currentTarget.closest(".point-box")?.querySelector<HTMLButtonElement>(".point-list button")?.focus();
        }}/></label>
      <div className="db-filters">
        {!!projects.length && <Select label={msg("Проект таблицы")} value={scope} onChange={e=>{
          setScope(e.target.value);setDatabase("");setSchema("");setLimit(40);
        }}>
          <option value="">{msg("Все проекты")}</option>{projects.map(v=><option key={v}>{v}</option>)}
        </Select>}
        <Select label={msg("Источник таблицы")} value={database} onChange={e=>{setDatabase(e.target.value);setSchema("");setLimit(40);}}>
          <option value="">{msg("Все источники")}</option>{sources.map(v=><option key={v} value={v}>{sourceLabel(v)}</option>)}
        </Select>
        <Select label={msg("Схема таблицы")} value={schema} onChange={e=>{setSchema(e.target.value);setLimit(40);}}>
          <option value="">{msg("Все схемы")}</option>{schemas.map(v=><option key={v}>{v}</option>)}
        </Select>
      </div>
      <div className="point-list" key={JSON.stringify([scope,database,schema,text])}>
        {!results.length && <Button variant="link" onClick={()=>{setScope("");setDatabase("");setSchema("");setText("");setLimit(40);}}>{msg("Ничего не найдено · Сбросить")}</Button>}
        {results.slice(0,limit).map(t=>{
          const match=term && t.columns.find(c=>[c.name,c.property].some(v=>v?.toLowerCase().includes(term)));
          return <Button key={t.item.id} className="lib-row" onClick={()=>pick(t)}>
            <Icon name="read"/><span>{t.name}<small>{origin(t)}{t.model && t.model!==t.name && " · "+t.model}
              {match && " · "+match.name}</small></span><small>{msg("Полей ·")+" "}{t.columns.length}</small><Icon name="right"/>
          </Button>;
        })}
        {results.length>limit && <Button variant="link" onClick={()=>setLimit(limit+40)}>{msg("Ещё таблицы")}</Button>}
      </div>
    </div>
  </Dialog>;
}
