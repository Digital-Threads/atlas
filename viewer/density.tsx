import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { CatalogIndex, Item } from "../src/core/impact";
import type { Page } from "./catalog";
import { Icon } from "./icon";
import { kinds, relations } from "./labels";
import { Button, IconButton, Select } from "./ui";
import "./density.css";

const typeName=(type:string)=>kinds[type] ?? type;
const scale=["0","1","2–3","4–7","8–15","16+"];
const level=(value:number)=>value ? Math.min(scale.length-1,Math.floor(Math.log2(value))+1) : 0;
const format=(value:number)=>value.toLocaleString("ru");
const label=(item:Item)=>[item.project,typeName(item.type),item.label].filter(Boolean).join(" · ");
const columnsForWidth=()=>innerWidth>=1160 ? 25 : innerWidth>=1000 ? 12 : innerWidth>=760 ? 8 : 6;
type Props={
  catalog:CatalogIndex; items:Item[]; page:Page;
  move:(next:Page,replace?:boolean)=>void; visit:(item:Item)=>void;
};

// Every cell represents a real object. Count distinct edges rather than
// neighbours: parallel links carry separate evidence, a self-loop counts once.
function counts(catalog:CatalogIndex,item:Item) {
  const incoming=catalog.incoming.get(item.id) ?? [];
  const outgoing=catalog.outgoing.get(item.id) ?? [];
  let loops=0;
  for(const link of outgoing)if(link.to===item.id)loops++;
  return {incoming:incoming.length,outgoing:outgoing.length,total:incoming.length+outgoing.length-loops};
}

export function Density({catalog,items,page,move,visit}:Props) {
  const [columns,setColumns]=useState(columnsForWidth);
  const grid=useRef<HTMLDivElement>(null);
  const hint=useRef<HTMLSpanElement>(null);
  useEffect(()=>{
    let frame=0;
    const update=()=>{
      setColumns(columnsForWidth());
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(()=>{
        const focused=document.activeElement;
        if(focused?.closest(".density-controls, .lib-top"))return;
        grid.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({block:"nearest"});
      });
    };
    window.addEventListener("resize",update);
    return ()=>{cancelAnimationFrame(frame);window.removeEventListener("resize",update);};
  },[]);
  const size=columns===25?250:columns>=8?72:24;
  const direction=page.direction==="incoming"||page.direction==="outgoing"?page.direction:"total";
  const types=useMemo(()=>[...new Set(items.map(item=>item.type))]
    .sort((a,b)=>typeName(a).localeCompare(typeName(b),"ru")),[items]);
  const sorted=useMemo(()=>{
    const result=[];
    for(const item of items){
      if(page.type && page.type!==item.type)continue;
      result.push({item,value:counts(catalog,item)[direction]});
    }
    if(page.sort==="name"){
      const names=new Intl.Collator("ru",{numeric:true});
      result.sort((a,b)=>names.compare(a.item.label,b.item.label));
    }else result.sort((a,b)=>b.value-a.value);
    return result;
  },[catalog,items,direction,page.type,page.sort]);
  const rows=useMemo(()=>{
    const query=page.query?.trim().toLowerCase();
    if(!query)return sorted;
    return sorted.filter(({item})=>item.label.toLowerCase().includes(query) ||
      item.id.toLowerCase().includes(query) || item.file?.toLowerCase().includes(query));
  },[sorted,page.query]);
  const selected=useMemo(()=>page.pick ? rows.findIndex(r=>r.item.id===page.pick) : 0,[rows,page.pick]);
  const start=Math.floor(Math.max(0,selected)/size)*size;
  const shown=rows.slice(start,start+size);
  const current=rows[selected]?.item;
  const details=current && counts(catalog,current);
  const adjacent=useMemo(()=>{
    const found=new Map<string,string>();
    if(current)for(const incoming of [true,false]){
      const edges=(incoming?catalog.incoming:catalog.outgoing).get(current.id) ?? [];
      for(const edge of edges){
        const id=incoming?edge.from:edge.to;
        if(id!==current.id && !found.has(id))found.set(id,(incoming?"← ":"→ ")+(relations[edge.type]??edge.type));
      }
    }
    return found;
  },[catalog,current]);
  const choose=(position:number,focus=false)=>{
    const target=rows[position];
    if(!target)return;
    move({...page,pick:target.item.id},true);
    if(focus)requestAnimationFrame(()=>grid.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus());
  };
  function navigate(e:KeyboardEvent) {
    const keys:Record<string,number>={
      ArrowRight:selected+1,ArrowLeft:selected-1,ArrowUp:selected-columns,ArrowDown:selected+columns,
      PageDown:Math.min(selected+size,rows.length-1),PageUp:Math.max(selected-size,0),
      Home:e.ctrlKey?0:start,End:e.ctrlKey?rows.length-1:start+shown.length-1,
    };
    if(Object.hasOwn(keys,e.key)){
      e.preventDefault();
      choose(keys[e.key],true);
    }
  }
  const clear=()=>move({tab:"home",mode:"density"});
  const preview=(text:string)=>{if(hint.current)hint.current.textContent=text;};
  return <div className="lib-content density">
    <div className="density-controls">
      <Button variant="outline" onClick={()=>move({tab:"home",project:page.project})}><Icon name="left"/>К обзору</Button>
      <h2>Связи объектов</h2>
      {catalog.projects && <Select label="Проект" value={page.project ?? ""} onChange={e=>move({...page,project:e.target.value,pick:undefined,type:undefined})}>
        <option value="">Все проекты</option>
        {catalog.projects.map(id=><option key={id}>{id}</option>)}
      </Select>}
      <Select label="Тип объекта" value={page.type ?? ""} onChange={e=>move({...page,type:e.target.value,pick:undefined})}>
        <option value="">Все типы</option>
        {types.map(type=><option key={type} value={type}>{typeName(type)}</option>)}
      </Select>
      <Select label="Направление связи" value={direction} onChange={e=>move({...page,direction:e.target.value})}>
        <option value="total">Все связи</option><option value="incoming">Входящие</option><option value="outgoing">Исходящие</option>
      </Select>
      <Select label="Порядок объектов" value={page.sort==="name"?"name":"degree"} onChange={e=>move({...page,sort:e.target.value})}>
        <option value="degree">По связям</option><option value="name">По имени</option>
      </Select>
    </div>
    {!current || !details ? <div className="lib-empty" role="status">
      {page.query && !rows.length ? "По запросу ничего не найдено." : "Объект недоступен в этом срезе."}
      {page.query && <Button variant="link" onClick={()=>move({...page,query:undefined,pick:undefined},true)}>Очистить поиск</Button>}
      <Button variant="link" onClick={clear}>Показать все объекты</Button></div> :
    <div className="density-body">
      <section className="density-board" aria-label="Объекты по числу прямых связей">
        <div className="density-head">
          <strong>{format(start+1)}–{format(start+shown.length)} из {format(rows.length)}</strong>
          <IconButton variant="outline" name="left" label="Предыдущая страница" disabled={!start} onClick={()=>choose(start-size)}/>
          <IconButton variant="outline" name="right" label="Следующая страница" disabled={start+size>=rows.length} onClick={()=>choose(start+size)}/>
        </div>
        <div ref={grid} className="density-grid" role="group" aria-label="Объекты. Для выбора используйте стрелки."
          onKeyDown={navigate} onPointerLeave={()=>preview(label(current))}
          style={{gridTemplateColumns:"repeat("+columns+",minmax(0,1fr))"}}>
          {shown.map(({item,value},i)=>{
            const name=label(item);
            const relation=adjacent.get(item.id);
            return <button key={item.id} type="button" className="density-cell" data-tone={level(value)} data-id={item.id}
              aria-label={name+" · "+format(value)+(relation?" · "+relation:"")}
              aria-pressed={item===current} tabIndex={item===current?0:-1} data-neighbor={!!relation || undefined}
              onPointerEnter={()=>preview(name)} onClick={()=>choose(start+i)}>
              {value>999?"999+":value}
            </button>;
          })}
        </div>
        <div className="density-hint"><Icon name="center"/><span key={current.id} ref={hint}>{label(current)}</span></div>
        <div className="density-legend">
          {scale.map((text,i)=><span key={text}><i data-tone={i}/>{text}</span>)}
          <span><i data-neighbor="true"/>Сосед</span>
        </div>
      </section>
      <section className="density-inspector" data-id={current.id} aria-label="Выбранный объект">
        <div aria-live="polite" aria-atomic="true">
          <span className="lib-type">{typeName(current.type)}</span>
          <h3>{current.label}</h3>
          <small>{current.file ?? current.project ?? current.id}{current.line && " · L"+current.line}</small>
          <div className="density-stats">
            {([["total","Всего"],["incoming","Входящие"],["outgoing","Исходящие"]] as const).map(([key,title])=>
              <div key={key} data-active={direction===key}><b>{format(details[key])}</b>{title}</div>)}
          </div>
        </div>
        <div className="density-actions">
          <Button variant="primary" onClick={()=>visit(current)}>Карточка<Icon name="right"/></Button>
          <Button variant="outline" onClick={()=>move({tab:"map",root:current.id})}><Icon name="map"/>На карте</Button>
        </div>
        <Button variant="link" onClick={()=>move({tab:"all",id:current.id,impact:"1"})}><Icon name="path"/>Что затронет</Button>
        <p>Число прямых связей в графе, включая связи с объектами за пределами выборки.</p>
      </section>
    </div>}
  </div>;
}
