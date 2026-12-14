import { Graphic, focusPanel } from "./graphic";
import { useEffect, useMemo, useRef, useState } from "react";
import { explorePath, relationCategories, relationCategory, traceBranch, traceRelations,
  type Category, type Direction } from "../src/core/navigation";
import type { CatalogIndex, Item, Relation } from "../src/core/impact";
import type { RequestIndex } from "../src/core/request-flow";
import type { Page } from "./catalog";
import { JourneyMap } from "./journey-map";
import { PointSearch } from "./point-search";
import { Button, Dialog, IconButton, Select, Segments } from "./ui";
import { Icon } from "./icon";
import { kinds, relations } from "./labels";
import "./journey.css";

const names: Record<Category,string> = {
  calls:"Вызовы и обработчики",events:"События и очереди",data:"Операции с данными",
  external:"Внешние подключения",structure:"Структура и настройки",
};
const depths=[1,2,3,4,5,10,20,40];
type Visit=(item:Item,line?:number)=>void;
type Props={catalog:CatalogIndex;index:RequestIndex;page:Page;move:(page:Page,replace?:boolean)=>void;visit:Visit};

function example(index:RequestIndex,catalog:CatalogIndex,project?:string) {
  const rpc=index.workspace?.links.find(l=>l.status==="linked" && l.handler && l.protocol==="grpc" && (!project || project===l.source));
  if(rpc) return {from:catalog.owners?.[rpc.id]?.[0]?.id ?? rpc.caller,to:rpc.handler};
  const routes=index.routes.filter(r=>!project || catalog.nodes.get(r.id)?.project===project);
  const from=(routes.find(r=>r.label.startsWith("POST ") && r.handlers.length===1) ?? routes[0])?.id ??
    [...catalog.nodes.values()].find(n=>(!project || n.project===project) && catalog.outgoing.has(n.id))?.id;
  if(!from) return {};
  const trace=traceRelations(catalog,from,{maxDepth:6,maxNodes:80,categories:["calls","events","data","external"]});
  const sample=trace.links.find(l=>l.edge.type==="writes" || l.edge.type==="reads") ??
    trace.links.find(l=>l.edge.type==="connects_to") ?? trace.links.at(-1);
  return {from,to:sample?.node.id};
}

function Filters({skip,apply,close}:{skip:Category[];apply:(skip:Category[])=>void;close:()=>void}) {
  const [draft,setDraft]=useState(skip);
  return <Dialog title="Фильтры связей" close={close} className="point-search">
    <div className="point-box">
      <div className="point-row"><h2>Типы связей</h2><IconButton name="close" label="Закрыть фильтры" onClick={close}/></div>
      {relationCategories.map(c=><label className="journey-check" key={c}>
        <input type="checkbox" checked={!draft.includes(c)} onChange={()=>setDraft(draft.includes(c)?draft.filter(x=>x!==c):[...draft,c])}/>
        {names[c]}</label>)}
      <div className="point-row">
        <Button variant="link" onClick={()=>setDraft([])}>Включить все</Button>
        <Button variant="primary" disabled={draft.length===relationCategories.length} onClick={()=>apply(draft)}>Применить</Button>
      </div>
    </div>
  </Dialog>;
}

function Evidence({catalog,edge,reverse,visit}:{catalog:CatalogIndex;edge:Relation;reverse:boolean;visit:Visit}) {
  const source=catalog.nodes.get(edge.from)!;
  const destination=catalog.nodes.get(edge.to)!;
  const category=relationCategory(edge.type);
  const name=(item:Item)=>source.project!==destination.project && item.project ? item.project+" · "+item.label : item.label;
  return <div className="journey-proof">
    <span className={"lib-type"+(edge.inferred?" medium":"")}>{relations[edge.type]??edge.type}</span>
    {reverse && <span className="lib-type medium">Обратный обход</span>}
    <p>{name(source)} → {name(destination)}</p>
    {edge.detail && <small>{edge.detail}</small>}
    {edge.inferred && <small>Связь предполагается по коду или конфигурации.</small>}
    {edge.type==="implements" && reverse && <small>От порта к реализации по объявлению адаптера.</small>}
    {category==="structure" && <small>Структурная связь сама по себе не подтверждает вызов.</small>}
    {category==="events" && <small>Факт доставки и запуска обработчика неизвестен.</small>}
    {edge.lines?.map((line,i)=><Button variant="link" key={i} onClick={()=>visit(source,line)}>
      <Icon name="file"/>{source.file ?? source.label} · L{line}</Button>)}
  </div>;
}

export function Journey({catalog,index,page,move,visit}:Props) {
  const [dialog,setDialog]=useState<"from"|"to"|"filter">();
  const [limit,setLimit]=useState(35);
  const branches=useRef<HTMLDivElement>(null);
  const panel=useRef<HTMLDivElement>(null);
  const root=useRef<HTMLDivElement>(null);
  const trace=page.trace==="1";
  const defaults=useMemo(()=>page.from || page.to ? {} : example(index,catalog,page.project),[catalog,index,page.from,page.to,page.project]);
  const from=page.from ?? defaults.from;
  const to=page.to ?? defaults.to;
  const start=from ? catalog.nodes.get(from) : undefined;
  const target=to ? catalog.nodes.get(to) : undefined;
  const direction:Direction=page.direction==="incoming" || page.direction==="both" ? page.direction : "outgoing";
  const maxDepth=page.depth==="all"?null:depths.includes(Number(page.depth))?Number(page.depth):trace?3:20;
  const skip=useMemo(()=>relationCategories.filter(c=> (page.skip?.split(",") ?? (trace?["structure"]:[])).includes(c)),[page.skip,trace]);
  const options=useMemo(()=>({direction,maxDepth,categories:relationCategories.filter(c=>!skip.includes(c))}),[direction,maxDepth,skip]);
  const tree=useMemo(()=>trace && start ? traceRelations(catalog,start.id,options) : undefined,[catalog,options,trace,start]);
  const tip=tree?.links.find(l=>l.edge.id===page.pick) ?? tree?.links.at(-1);
  const chain=useMemo(()=>tree ? traceBranch(tree,tip) : explorePath(catalog,from??"",to??"",options),
    [catalog,from,to,options,tree,tip]);
  const at=chain.nodes[Number(page.at)] ? Number(page.at) : chain.nodes.length-1;
  const selected=chain.nodes[at];
  const edge=chain.edges[at-1];
  const limited=chain.status==="limit";
  const missing=(from && !start) || (!trace && to && !target);
  const change=(values:Partial<Page>,replace=false)=>{
    setDialog(undefined);
    move({...page,from,to,at:undefined,pick:undefined,...values},replace);
  };
  const select=(i:number)=>change({at:String(i),pick:tip?.edge.id},true);
  const reveal=()=>{
    if(panel.current) panel.current.scrollTop=0;
    if(root.current) root.current.scrollTop=0;
  };
  useEffect(reveal,[chain,at]);
  const point=(value:Item|undefined,side:"from"|"to")=>
    <Button className="journey-point" variant="outline" title={value?.label} aria-label={side==="from"?"Выбрать начало":"Выбрать цель"}
      onClick={()=>setDialog(side)}>
      <b>{side==="from"?"А":"Б"}</b>
      <span><small>{value ? [kinds[value.type]??value.type,value.project].filter(Boolean).join(" · ") : side==="from"?"Начало":"Цель"}</small>
        <strong>{value?.label ?? "Выбрать объект"}</strong></span>
      <Icon name="search" size={16}/>
    </Button>;
  return <div ref={root} className="journey">
    <div className="journey-settings">
      <Segments label="Режим пути">
        <Button aria-pressed={!trace} onClick={()=>{if(trace) change({trace:undefined,skip:undefined,depth:undefined,to:to??tip?.node.id});}}>Путь</Button>
        <Button aria-pressed={trace} onClick={()=>{if(!trace) change({trace:"1",skip:undefined,depth:undefined});}}>Трассировка</Button>
      </Segments>
      <Select label="Направление пути" value={direction} onChange={e=>change({direction:e.target.value})}>
        <option value="outgoing">{trace?"От источника":"По стрелкам"}</option>
        <option value="incoming">{trace?"К источнику":"Против стрелок"}</option>
        <option value="both">В обе стороны</option>
      </Select>
      <Select label="Глубина пути" value={String(maxDepth??"all")} onChange={e=>change({depth:e.target.value})}>
        {depths.map(n=><option key={n} value={n}>Глубина · {n}</option>)}
        <option value="all">Вся глубина</option>
      </Select>
      <Button variant="outline" aria-label="Фильтры связей" aria-pressed={!!skip.length} onClick={()=>setDialog("filter")}>
        <Icon name="config"/><span>Связи</span> {relationCategories.length-skip.length}/{relationCategories.length}</Button>
    </div>
    <div className="journey-left">
      <div className="journey-pair">
        {point(start,"from")}
        {!trace ? <>
          <IconButton name="swap" label="Поменять точки местами" disabled={!start || !target} onClick={()=>change({from:to,to:from})}/>
          {point(target,"to")}
        </> : <Button className="trace-summary" variant="outline" disabled={!tree?.links.length}
          onClick={()=>{
            const first=branches.current?.querySelector("button");
            first?.focus({preventScroll:true});
            branches.current?.scrollIntoView({block:"start"});
          }}>
          <span>Выбрать ветку · {tree?.links.length??0}
            <small>{tree?.truncated?"Лимит схемы":tree?.limited?"Глубина ограничена":"По исходному коду"}</small>
          </span>
          <Icon name="right" size={16}/>
        </Button>}
      </div>
      {selected ? <Graphic label="К точкам пути" onRead={()=>focusPanel(panel.current)}>
        <JourneyMap path={chain} selected={at} pick={select}/>
      </Graphic> :
        <div className="journey-empty" role="status">
          <Icon name="path" size={30}/>
          <h2>{missing?"Объект отсутствует в снимке":!start?"Выберите начало":!target?"Куда ведёт путь?":
            limited?"Достигнут предел глубины":"Путь не найден"}</h2>
          {missing || !start || !target ? <Button variant="primary" onClick={()=>setDialog(start?"to":"from")}>
            <Icon name="search"/>{start?"Найти цель":"Найти начало"}</Button> :
            <>
              <p>{limited?"Поиск остановлен на глубине "+maxDepth+". Дальше есть непроверенные связи.":
                "Для выбранных типов связей и направления путь отсутствует в этом снимке."}</p>
              {limited && <Button variant="primary" onClick={()=>change({depth:"all"})}>Снять ограничение глубины</Button>}
              {direction!=="both" && <Button variant="outline" onClick={()=>change({direction:"both"})}>Искать в обе стороны</Button>}
              {!!skip.length && <Button variant="link" onClick={()=>change({skip:"none"})}>Сбросить фильтры</Button>}
            </>}
        </div>}
    </div>
    <div className="journey-panel" tabIndex={-1} ref={panel} role="region" aria-label="Детали пути">
      {selected ? <>
        <div className="journey-step" aria-live="polite">
          <span>{trace?"Ветка":"Путь"} · {at+1} из {chain.nodes.length}</span>
          <IconButton name="left" label="Назад по пути" disabled={!at} onClick={()=>select(at-1)}/>
          <IconButton name="right" label="Вперёд по пути" disabled={at===chain.nodes.length-1} onClick={()=>select(at+1)}/>
        </div>
        <h2>{selected.label}</h2>
        {!trace && chain.status==="same" && <p role="status">Точки совпадают. Переходов нет.</p>}
        {trace && !tree?.links.length && <p role="status">По заданным условиям связей не найдено.</p>}
        {edge && <Evidence catalog={catalog} edge={edge} reverse={chain.reversed[at-1]} visit={visit}/>}
        <Button className="journey-source" variant="link" onClick={()=>visit(selected,selected.line)}>
          <Icon name="file"/>{selected.file ? selected.file+(selected.line?" · L"+selected.line:"") : "Открыть объект"}</Button>
        <div className="journey-actions">
          <Button variant="outline" onClick={()=>change({from:selected.id})}>Начать здесь</Button>
          <Button variant="outline" onClick={()=>change({trace:undefined,to:selected.id})}>Сделать целью</Button>
        </div>
        <div className="journey-list" ref={branches}>
          <h3>{trace?"Выбор ветки":"Точки пути"}<small>{trace?tree?.links.length:chain.nodes.length}</small></h3>
          {tree ? tree.links.slice(0,limit).map(l=><Button key={l.edge.id} className="lib-row" aria-pressed={tip===l}
            onClick={()=>{reveal();change({pick:l.edge.id});}}>
            <b>{l.depth}</b><span>{l.node.label}<small>{l.node.project && l.node.project+" · "}{tree.visits[l.parent].node.label} {l.reversed?"←":"→"} {relations[l.edge.type]??l.edge.type}</small></span>
          </Button>) : chain.nodes.slice(0,limit).map((item,i)=><Button key={i} className="lib-row"
            aria-pressed={i===at} onClick={()=>{reveal();select(i);}}>
            <b>{i+1}</b><span>{item.label}<small>{item.project && item.project+" · "}{i ? (chain.reversed[i-1]?"← ":"→ ")+(relations[chain.edges[i-1].type]??chain.edges[i-1].type) : "Начало"}</small></span>
          </Button>)}
          {(tree?.links.length??chain.nodes.length)>limit && <Button variant="link" onClick={()=>setLimit(limit+50)}>Ещё</Button>}
        </div>
        {tree?.limited && !tree.truncated && <Button variant="link" onClick={()=>change({depth:"all"})}>Снять ограничение глубины</Button>}
        {tree?.truncated && <p>Показана часть связей. Сузьте фильтр или выберите новую начальную точку.</p>}
      </> : <>
        <h2>Поиск пути</h2>
        <p>Выберите два объекта. Atlas найдёт кратчайшую цепочку в графе проекта.</p>
        {start && <Button variant="link" onClick={()=>change({trace:"1"})}>Показать ветки от начала</Button>}
      </>}
      {catalog.incomplete && <p className="journey-caution">Снимок неполный. Часть межсервисных переходов не подтверждена.</p>}
      <small>Карта показывает связи в исходном коде. Фактическое выполнение запроса может отличаться.</small>
    </div>
    {dialog==="filter" ? <Filters skip={skip} close={()=>setDialog(undefined)}
      apply={items=>change({skip:items.join(",")||"none"})}/> :
      dialog && <PointSearch catalog={catalog} title={dialog==="from"?"Начало пути":"Цель пути"}
        close={()=>setDialog(undefined)} choose={id=>change({[dialog]:id})}/>}
  </div>;
}
