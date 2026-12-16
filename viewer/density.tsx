import { msg, locale } from "./i18n";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { CatalogIndex, Item } from "../src/core/impact";
import type { Page } from "./catalog";
import { Icon } from "./icon";
import { kinds, relations } from "./labels";
import { Button, IconButton, Select } from "./ui";
import "./density.css";

const typeName=(type:string)=>kinds[type] ?? type;
const titles = { total:msg("Прямые связи"), incoming:msg("Входящие связи"), outgoing:msg("Исходящие связи") };
const meaning = {
  total:msg("Число показывает, сколько прямых связей есть у объекта."),
  incoming:msg("Число показывает, сколько связей ведёт к объекту."),
  outgoing:msg("Число показывает, сколько связей идёт от объекта."),
};

// Vary the scale with the visible page. Equal counts always have the same color.
function shades(values:number[]) {
  const low=Math.min(...values), high=Math.max(...values);
  const span=Math.log1p(high-low);
  const tones=new Map<number, number[]>();
  const cells=values.map(value=>{
    const tone=span ? Math.round(5*Math.log1p(value-low)/span) : value ? 3 : 0;
    const range=tones.get(tone) ?? [value,value];
    tones.set(tone,[Math.min(range[0],value),Math.max(range[1],value)]);
    return tone;
  });
  return {cells,ranges:[...tones.entries()].sort(([a],[b])=>a-b)};
}
const format=(value:number)=>value.toLocaleString(locale);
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
  const named=page.section==="list";
  const setNamed=(list:boolean)=>move({...page,section:list?"list":undefined},true);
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
    .sort((a,b)=>typeName(a).localeCompare(typeName(b),locale)),[items]);
  const sorted=useMemo(()=>{
    const result=[];
    for(const item of items){
      if(page.type && page.type!==item.type)continue;
      result.push({item,value:counts(catalog,item)[direction]});
    }
    if(page.sort==="name"){
      const names=new Intl.Collator(locale,{numeric:true});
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
  const scale=shades(shown.map(row=>row.value));
  const current=rows[selected]?.item;
  useEffect(()=>{
    const element=grid.current;
    const cell=element?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if(element && cell) {
      const frame=element.getBoundingClientRect(), item=cell.getBoundingClientRect();
      if (item.bottom>frame.bottom) element.scrollTop+=item.bottom-frame.bottom;
      else if (item.top<frame.top) element.scrollTop+=item.top-frame.top;
    }
  },[named,current,columns]);
  const details=current && counts(catalog,current);
  const {adjacent,breakdown}=useMemo(()=>{
    const found=new Map<string,string>();
    const types=new Map<string,number>();
    if(current)for(const incoming of [true,false]){
      const edges=(incoming?catalog.incoming:catalog.outgoing).get(current.id) ?? [];
      for(const edge of edges){
        const id=incoming?edge.from:edge.to;
        if (direction!=="total" ? direction===(incoming?"incoming":"outgoing") : incoming || id!==current.id)
          types.set(edge.type,(types.get(edge.type)??0)+1);
        if(id!==current.id && !found.has(id))found.set(id,(incoming?"← ":"→ ")+(relations[edge.type]??edge.type));
      }
    }
    return {adjacent:found,breakdown:[...types.entries()].sort((a,b)=>b[1]-a[1])};
  },[catalog,current,direction]);
  const choose=(position:number,focus=false)=>{
    const target=rows[position];
    if(!target)return;
    move({...page,pick:target.item.id},true);
    if(focus)requestAnimationFrame(()=>grid.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus());
  };
  function navigate(e:KeyboardEvent) {
    const keys:Record<string,number>={
      ArrowRight:selected+1,ArrowLeft:selected-1,ArrowUp:selected-(named?1:columns),ArrowDown:selected+(named?1:columns),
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
      <Button variant="outline" onClick={()=>move({tab:"home",project:page.project})}><Icon name="left"/>{msg("К обзору")}</Button>
      <h2>{msg("Связи объектов")}</h2>
      {catalog.projects && <Select label={msg("Проект")} value={page.project ?? ""} onChange={e=>move({...page,project:e.target.value,pick:undefined,type:undefined})}>
        <option value="">{msg("Все проекты")}</option>
        {catalog.projects.map(id=><option key={id}>{id}</option>)}
      </Select>}
      <Select label={msg("Тип объекта")} value={page.type ?? ""} onChange={e=>move({...page,type:e.target.value,pick:undefined})}>
        <option value="">{msg("Все типы")}</option>
        {types.map(type=><option key={type} value={type}>{typeName(type)}</option>)}
      </Select>
      <Select label={msg("Направление связи")} value={direction} onChange={e=>move({...page,direction:e.target.value})}>
        <option value="total">{msg("Все связи")}</option><option value="incoming">{msg("Входящие")}</option><option value="outgoing">{msg("Исходящие")}</option>
      </Select>
      <Select label={msg("Порядок объектов")} value={page.sort==="name"?"name":"degree"} onChange={e=>move({...page,sort:e.target.value})}>
        <option value="degree">{msg("По связям")}</option><option value="name">{msg("По имени")}</option>
      </Select>
    </div>
    {!current || !details ? <div className="lib-empty" role="status">
      {page.query && !rows.length ? msg("По запросу ничего не найдено.") : msg("Объект недоступен в этом срезе.")}
      {page.query && <Button variant="link" onClick={()=>move({...page,query:undefined,pick:undefined},true)}>{msg("Очистить поиск")}</Button>}
      <Button variant="link" onClick={clear}>{msg("Показать все объекты")}</Button></div> :
    <div className="density-body">
      <section className="density-board" aria-label={msg("Объекты по числу прямых связей")}>
        <div className="density-intro">
          <div><h3>{titles[direction]}</h3>
            <p>{named ? msg("Строка") : msg("Ячейка")}{" "+msg("— один объект.")+" "}{meaning[direction]}</p>
          </div>
          <div className="density-view switch" role="group" aria-label={msg("Отображение объектов")}>
            <Button aria-pressed={!named} onClick={()=>setNamed(false)}><Icon name="grid"/>{msg("Сетка")}</Button>
            <Button aria-pressed={named} onClick={()=>setNamed(true)}><Icon name="list"/>{msg("Список")}</Button>
          </div>
        </div>
        <div className="density-head">
          <strong>{format(start+1)}–{format(start+shown.length)}{" "+msg("из")+" "}{format(rows.length)}</strong>
          <IconButton variant="outline" name="left" label={msg("Предыдущая страница")} disabled={!start} onClick={()=>choose(start-size)}/>
          <IconButton variant="outline" name="right" label={msg("Следующая страница")} disabled={start+size>=rows.length} onClick={()=>choose(start+size)}/>
        </div>
        <div className="density-hint"><Icon name="center"/><span key={current.id} ref={hint}>{label(current)}</span></div>
        <div ref={grid} className={"density-grid"+(named?" named-grid":"")} role="group" aria-label={msg("Объекты. Для выбора используйте стрелки.")}
          onKeyDown={navigate} onPointerLeave={()=>preview(label(current))}
          style={{gridTemplateColumns:"repeat("+(named?1:columns)+",minmax(0,1fr))"}}>
          {shown.map(({item,value},i)=>{
            const name=label(item);
            const relation=adjacent.get(item.id);
            const tooltip=name+" · "+titles[direction]+" · "+format(value)+(relation?" · "+relation:"");
            return <button key={item.id} type="button" className="density-cell" data-tone={named?undefined:scale.cells[i]} data-id={item.id}
              aria-label={tooltip} title={tooltip}
              aria-pressed={item===current} tabIndex={item===current?0:-1} data-neighbor={!!relation || undefined}
              onPointerEnter={()=>preview(tooltip)} onClick={()=>choose(start+i)}>
              {named ? <><span>{typeName(item.type)}</span><strong>{item.label}
                <small>{item.file ?? item.project ?? item.id}</small></strong><b>{format(value)}</b></> : value>999?"999+":value}
            </button>;
          })}
        </div>
        {!named && <div className="density-legend">
          <strong>{msg("Связей на странице")}</strong>
          {scale.ranges.map(([tone,[a,b]])=><span key={tone}><i data-tone={tone}/>{a===b?format(a):format(a)+"–"+format(b)}</span>)}
          <span><i data-neighbor="true"/>{msg("Есть связь с выбранным объектом")}</span>
        </div>}
      </section>
      <section className="density-inspector" data-id={current.id} aria-label={msg("Выбранный объект")}>
        <div aria-live="polite" aria-atomic="true">
          <span className="lib-type">{typeName(current.type)}</span>
          <h3>{current.label}</h3>
          <small>{current.file ?? current.project ?? current.id}{current.line && " · L"+current.line}</small>
          <div className="density-stats">
            {([["total",msg("Всего")],["incoming",msg("Входящие")],["outgoing",msg("Исходящие")]] as const).map(([key,title])=>
              <div key={key} data-active={direction===key}><b>{format(details[key])}</b>{title}</div>)}
          </div>
        </div>
        <div className="density-kinds">
          <strong>{titles[direction]} · {format(details[direction])}</strong>
          {breakdown.map(([type,count])=><div key={type}><span>{relations[type] ?? type}</span><b>{format(count)}</b></div>)}
          {!breakdown.length && <p>{msg("Связей в этом направлении нет.")}</p>}
        </div>
        <div className="density-actions">
          <Button variant="primary" onClick={()=>visit(current)}>{msg("Карточка")}<Icon name="right"/></Button>
          <Button variant="outline" onClick={()=>move({tab:"map",root:current.id})}><Icon name="map"/>{msg("На карте")}</Button>
        </div>
        <Button variant="link" onClick={()=>move({tab:"all",id:current.id,impact:"1"})}><Icon name="path"/>{msg("Что затронет")}</Button>
        <p>{msg("Учитываются связи с объектами вне фильтра. Несколько связей с одним объектом считаются отдельно.")}</p>
      </section>
    </div>}
  </div>;
}
