import { msg } from "./i18n";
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
  calls:msg("Вызовы и обработчики"),events:msg("События и очереди"),data:msg("Операции с данными"),
  external:msg("Внешние подключения"),structure:msg("Структура и настройки"),
};
const depths=[1,2,3,4,5,10,20,40];
type Visit=(item:Item,line?:number)=>void;
type Props={choose:(route:string,step:number)=>void;catalog:CatalogIndex;index:RequestIndex;page:Page;move:(page:Page,replace?:boolean)=>void;visit:Visit};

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
  return <Dialog title={msg("Фильтры связей")} close={close} className="point-search">
    <div className="point-box">
      <div className="point-row"><h2>{msg("Типы связей")}</h2><IconButton name="close" label={msg("Закрыть фильтры")} onClick={close}/></div>
      {relationCategories.map(c=><label className="journey-check" key={c}>
        <input type="checkbox" checked={!draft.includes(c)} onChange={()=>setDraft(draft.includes(c)?draft.filter(x=>x!==c):[...draft,c])}/>
        {names[c]}</label>)}
      <div className="point-row">
        <Button variant="link" onClick={()=>setDraft([])}>{msg("Включить все")}</Button>
        <Button variant="primary" disabled={draft.length===relationCategories.length} onClick={()=>apply(draft)}>{msg("Применить")}</Button>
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
    {reverse && <span className="lib-type medium">{msg("Обратный обход")}</span>}
    <p>{name(source)} {edge.type==="injects"?msg("получает зависимость"):edge.type==="has_method"?msg("содержит метод"):
      edge.type==="handles"?msg("обрабатывается методом"):edge.type==="calls"?msg("вызывает"):edge.type==="reads"?msg("читает из"):
      edge.type==="writes"?msg("записывает в"):"→"} {name(destination)}</p>
    {edge.detail && <small>{edge.detail}</small>}
    {edge.inferred && <small>{msg("Связь предполагается по коду или конфигурации.")}</small>}
    {edge.type==="implements" && reverse && <small>{msg("От порта к реализации по объявлению адаптера.")}</small>}
    {category==="structure" && <small>{msg("Структурная связь сама по себе не подтверждает вызов.")}</small>}
    {category==="events" && <small>{msg("Факт доставки и запуска обработчика неизвестен.")}</small>}
    {edge.lines?.map((line,i)=><Button variant="link" key={i} onClick={()=>visit(source,line)}>
      <Icon name="file"/>{source.file ?? source.label} · L{line}</Button>)}
  </div>;
}

export function Journey({catalog,index,page,move,visit,choose}:Props) {
  const [dialog,setDialog]=useState<"from"|"to"|"filter">();
  const [limit,setLimit]=useState(35);
  const branches=useRef<HTMLDivElement>(null);
  const panel=useRef<HTMLDivElement>(null);
  const root=useRef<HTMLDivElement>(null);
  const trace=page.trace==="1";
  const defaults=useMemo(()=>page.from || page.to ? {} : example(index,catalog,page.project),[catalog,index,page.from,page.to,page.project]);
  const from=page.from;
  const to=page.to;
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
  const shared=chain.edges.findIndex((e,i)=>e.type==="injects" && chain.edges[i+1]?.type==="injects" &&
    !chain.reversed[i] && chain.reversed[i+1]);
  const structural=chain.edges.some(e=>relationCategory(e.type)==="structure");
  const reverse=chain.reversed.some(Boolean);
  const uncertain=chain.edges.some(e=>e.inferred || e.conditional);
  const between=start?.project && target?.project && start.project!==target.project;
  const unresolved=between && index.workspace?.links.filter(l=>l.status!=="linked" && l.status!=="external" &&
    (l.source===start.project || l.source===target.project) &&
    (!l.destination || l.destination===start.project || l.destination===target.project));
  const request=start && index.routes.find(r=>r.id===start.id);
  const at=chain.nodes[Number(page.at)] ? Number(page.at) : chain.nodes.length-1;
  const selected=chain.nodes[at];
  const edge=chain.edges[at-1];
  const limited=chain.status==="limit";
  const missing=(from && !start) || (!trace && to && !target);
  const oldPoint=from && !start ? from : to && !target ? to : undefined;
  const alternatives=oldPoint?.includes("@") ? index.routes.filter(r=>r.id.split("@")[0]===oldPoint.split("@")[0]) : [];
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
    <Button className="journey-point" variant="outline" title={value?.label} aria-label={side==="from"?msg("Выбрать начало"):msg("Выбрать цель")}
      onClick={()=>setDialog(side)}>
      <b>{side==="from"?msg("А"):msg("Б")}</b>
      <span><small>{value ? [kinds[value.type]??value.type,value.project].filter(Boolean).join(" · ") : side==="from"?msg("Начало"):msg("Цель")}</small>
        <strong>{value?.label ?? msg("Выбрать объект")}</strong></span>
      <Icon name="search" size={16}/>
    </Button>;
  return <div ref={root} className="journey">
    <div className="journey-settings">
      <Segments label={msg("Режим пути")}>
        <Button aria-pressed={!trace} onClick={()=>{if(trace) change({trace:undefined,skip:undefined,depth:undefined,to:to??tip?.node.id});}}>{msg("Между А и Б")}</Button>
        <Button aria-pressed={trace} aria-label={msg("Трассировка")} onClick={()=>{if(!trace) change({trace:"1",skip:undefined,depth:undefined});}}>{msg("Ветки от А")}</Button>
      </Segments>
      <Select label={msg("Направление пути")} value={direction} onChange={e=>change({direction:e.target.value})}>
        <option value="outgoing">{trace?msg("От источника"):msg("По стрелкам")}</option>
        <option value="incoming">{trace?msg("К источнику"):msg("Против стрелок")}</option>
        <option value="both">{msg("В обе стороны")}</option>
      </Select>
      <Select label={msg("Глубина пути")} value={String(maxDepth??"all")} onChange={e=>change({depth:e.target.value})}>
        {depths.map(n=><option key={n} value={n}>{n===1?msg("Один шаг"):(msg("До")+" ")+n+(" "+msg("шагов"))}</option>)}
        <option value="all">{msg("Без ограничения")}</option>
      </Select>
      <Button variant="outline" aria-label={msg("Фильтры связей")} aria-pressed={!!skip.length} onClick={()=>setDialog("filter")}>
        <Icon name="config"/><span>{msg("Типы связей")}</span> {relationCategories.length-skip.length}/{relationCategories.length}</Button>
    </div>
    <div className="journey-left">
      <div className="journey-pair">
        {point(start,"from")}
        {!trace ? <>
          <IconButton name="swap" label={msg("Поменять точки местами")} disabled={!start || !target} onClick={()=>change({from:to,to:from})}/>
          {point(target,"to")}
        </> : <Button className="trace-summary" variant="outline" disabled={!tree?.links.length}
          onClick={()=>{
            const first=branches.current?.querySelector("button");
            first?.focus({preventScroll:true});
            branches.current?.scrollIntoView({block:"start"});
          }}>
          <span>{msg("Выбрать ветку ·")+" "}{tree?.links.length??0}
            <small>{tree?.truncated?msg("Лимит схемы"):tree?.limited?msg("Глубина ограничена"):msg("По исходному коду")}</small>
          </span>
          <Icon name="right" size={16}/>
        </Button>}
      </div>
      {chain.edges.length>0 && <div className="journey-summary" role="status">
        <div><strong>{shared>=0 ? (msg("Общая зависимость ·")+" ")+chain.nodes[shared+1].label :
          reverse ? msg("Путь проходит против стрелок") : structural ? msg("Связь через структуру кода") :
          uncertain ? msg("Часть шагов требует проверки") : msg("Связи по исходному коду")}</strong>
          <p>{shared>=0 ? chain.nodes[shared].label+(" "+msg("и")+" ")+chain.nodes[shared+2].label+
            (" "+msg("используют одну зависимость. Этот путь не подтверждает вызов")+" ")+chain.nodes.at(-1)?.label+(" "+msg("из точки А.")) :
            reverse ? msg("Пунктир отмечает обратные шаги. Это не порядок вызовов.") :
            structural ? msg("В цепочке есть связи между классами и их частями. Они не доказывают, что код выполняется в таком порядке.") :
            uncertain ? msg("Некоторые переходы зависят от условий или предполагаются по коду.") :
            msg("Выберите шаг, чтобы увидеть, где он описан. Стрелки показывают направление связей.")}
          </p>
          {shared>=0 && <small>{msg("Пунктир отмечает шаги против стрелок.")}</small>}</div>
        {request && <Button variant="outline" onClick={()=>choose(request.id,0)}><Icon name="play"/>{msg("Разобрать запрос")}</Button>}
        {!trace && (structural || reverse) && <Button variant="outline" onClick={()=>change({direction:"outgoing",skip:"structure,external,data,events"})}>{msg("Проверить путь по вызовам")}</Button>}
      </div>}
      {selected ? <Graphic label={msg("К точкам пути")} onRead={()=>focusPanel(panel.current)}>
        <JourneyMap path={chain} selected={at} pick={select}/>
      </Graphic> :
        <div className="journey-empty" role="status">
          <Icon name="path" size={30}/>
          <h2>{missing?msg("Объект отсутствует в снимке"):!start?msg("Выберите начало"):!target?msg("Куда ведёт путь?"):
            limited?msg("Достигнут предел глубины"):msg("Путь не найден")}</h2>
          {missing || !start || !target ? <>
            {missing && alternatives.length===1 && <>
              <p>{msg("После сканирования этот адрес найден в другом приложении. Проверьте новую точку.")}</p>
              <Button variant="outline" onClick={()=>change({[from && !start?"from":"to"]:alternatives[0].id,at:"0"})}>
                {alternatives[0].app?.name} · {alternatives[0].label}</Button>
            </>}
            {!missing && <p>{trace?msg("Выберите маршрут или метод. Atlas покажет связанные с ним ветки."):
              !start?msg("Укажите запрос или метод в точке А, а в точке Б выберите, например, таблицу. Atlas покажет, что их связывает."):
              msg("Выберите второй объект или посмотрите, куда ведут связи из точки А.")}</p>}
            <Button variant="primary" onClick={()=>setDialog(start?"to":"from")}>
              <Icon name="search"/>{start?msg("Найти цель"):msg("Найти начало")}</Button>
            {defaults.from && defaults.to && <Button variant="outline" onClick={()=>change(defaults)}>{msg("Показать пример")}</Button>}
            {start && !trace && <Button variant="outline" onClick={()=>change({trace:"1"})}>{msg("Показать ветки от А")}</Button>}
            {request && <Button variant="link" onClick={()=>choose(request.id,0)}>{msg("Разобрать запрос")}</Button>}
          </> :
            <>
              <p>{limited?(msg("Поиск остановлен на глубине")+" ")+maxDepth+msg(". Дальше есть непроверенные связи."):
                msg("Для выбранных типов связей и направления путь отсутствует в этом снимке.")}</p>
              {request && <Button variant="primary" onClick={()=>choose(request.id,0)}>
                <Icon name="play"/>{msg("Разобрать запрос")}</Button>}
              {!limited && unresolved && unresolved.length>0 && <>
                <p>{msg("В выбранных проектах есть вызовы без подтверждённого адресата ·")+" "}{unresolved.length}{msg(". Они могут вести за пределы этих проектов.")}</p>
                <Button variant="link" onClick={()=>move({tab:"map",mode:"links",pick:unresolved[0].id})}>{msg("Проверить адресата")}</Button>
              </>}
              {limited && <Button variant="primary" onClick={()=>change({depth:"all"})}>{msg("Снять ограничение глубины")}</Button>}
              {direction!=="both" && <Button variant="outline" onClick={()=>change({direction:"both"})}>{msg("Искать в обе стороны")}</Button>}
              {!!skip.length && <Button variant="link" onClick={()=>change({skip:"none"})}>{msg("Сбросить фильтры")}</Button>}
            </>}
        </div>}
    </div>
    <div className="journey-panel" tabIndex={-1} ref={panel} role="region" aria-label={msg("Детали пути")}>
      {selected ? <>
        <div className="journey-step" aria-live="polite">
          <span>{trace?msg("Ветка"):msg("Путь")} · {at+1}{" "+msg("из")+" "}{chain.nodes.length}</span>
          <IconButton name="left" label={msg("Назад по пути")} disabled={!at} onClick={()=>select(at-1)}/>
          <IconButton name="right" label={msg("Вперёд по пути")} disabled={at===chain.nodes.length-1} onClick={()=>select(at+1)}/>
        </div>
        <h2>{selected.label}</h2>
        {!trace && chain.status==="same" && <p role="status">{msg("Точки совпадают. Переходов нет.")}</p>}
        {trace && !tree?.links.length && <p role="status">{msg("По заданным условиям связей не найдено.")}</p>}
        {edge && <Evidence catalog={catalog} edge={edge} reverse={chain.reversed[at-1]} visit={visit}/>}
        <Button className="journey-source" variant="link" onClick={()=>visit(selected,selected.line)}>
          <Icon name="file"/>{selected.file ? selected.file+(selected.line?" · L"+selected.line:"") : msg("Открыть объект")}</Button>
        <div className="journey-actions">
          <Button variant="outline" onClick={()=>change({from:selected.id})}>{msg("Начать здесь")}</Button>
          <Button variant="outline" onClick={()=>change({trace:undefined,to:selected.id})}>{msg("Сделать целью")}</Button>
        </div>
        <div className="journey-list" ref={branches}>
          <h3>{trace?msg("Выбор ветки"):msg("Точки пути")}<small>{trace?tree?.links.length:chain.nodes.length}</small></h3>
          {tree ? tree.links.slice(0,limit).map(l=><Button key={l.edge.id} className="lib-row" aria-pressed={tip===l}
            onClick={()=>{reveal();change({pick:l.edge.id});}}>
            <b>{l.depth}</b><span>{l.node.label}<small>{l.node.project && l.node.project+" · "}{tree.visits[l.parent].node.label} {l.reversed?"←":"→"} {relations[l.edge.type]??l.edge.type}</small></span>
          </Button>) : chain.nodes.slice(0,limit).map((item,i)=><Button key={i} className="lib-row"
            aria-pressed={i===at} onClick={()=>{reveal();select(i);}}>
            <b>{i+1}</b><span>{item.label}<small>{item.project && item.project+" · "}{i ? (chain.reversed[i-1]?"← ":"→ ")+(relations[chain.edges[i-1].type]??chain.edges[i-1].type) : msg("Начало")}</small></span>
          </Button>)}
          {(tree?.links.length??chain.nodes.length)>limit && <Button variant="link" onClick={()=>setLimit(limit+50)}>{msg("Ещё")}</Button>}
        </div>
        {tree?.limited && !tree.truncated && <Button variant="link" onClick={()=>change({depth:"all"})}>{msg("Снять ограничение глубины")}</Button>}
        {tree?.truncated && <p>{msg("Показана часть связей. Сузьте фильтр или выберите новую начальную точку.")}</p>}
      </> : <>
        <h2>{msg("Как читать путь")}</h2>
        <p>{msg("Стрелка идёт от того, кто использует объект, к самому объекту. Например, от метода к таблице, которую он читает.")}</p>
        <p>{msg("«В обе стороны» позволяет найти общие зависимости. «Ветки от А» показывает сразу несколько направлений.")}</p>
        {start && <Button variant="link" onClick={()=>change({trace:"1"})}>{msg("Показать ветки от начала")}</Button>}
      </>}
      <small>{msg("Карта показывает связи в исходном коде. Фактическое выполнение запроса может отличаться.")}</small>
    </div>
    {dialog==="filter" ? <Filters skip={skip} close={()=>setDialog(undefined)}
      apply={items=>change({skip:items.join(",")||"none"})}/> :
      dialog && <PointSearch catalog={catalog} initialProject={dialog==="from"?page.project:undefined} title={dialog==="from"?msg("Начало пути"):msg("Цель пути")}
        close={()=>setDialog(undefined)} choose={id=>change({[dialog]:id})}/>}
  </div>;
}
