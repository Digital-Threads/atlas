import { msg } from "./i18n";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CatalogIndex, Item } from "../src/core/impact";
import { compareEnvironments, indexInfrastructure, operationMode, type Infrastructure, type OperationMode } from "../src/core/infrastructure";
import type { Move, Page } from "./catalog";
import { restoredRows } from "./history";
import { Icon } from "./icon";
import { Button, IconButton, SearchField, Segments, Select } from "./ui";
import { InfrastructureDetails, objectIcon, caption, scheduleLabel, statusLabel, typeLabel } from "./infrastructure-details";
import "./infrastructure.css";

const modes = [["runtime",msg("Топология"),"server"],["schedules",msg("Расписания"),"clock"],["delivery",msg("Сборка и CI"),"box"],
  ["configuration",msg("Конфигурация"),"config"],["compare",msg("Сравнение"),"compare"]] as const;
const questions:Record<OperationMode,string>={
  runtime:msg("Как связаны ресурсы?"),schedules:msg("Что запускается по расписанию?"),
  configuration:msg("Где заданы настройки?"),delivery:msg("Как собирается и выпускается проект?"),
};
type Mode = OperationMode | "compare";
type Props = {catalog:CatalogIndex;page:Page;move:Move;details:ReactNode;visit:(item:Item,line?:number,parent?:Item)=>void};
const envName = (env:string)=>env==="*" ? msg("Без привязки") : env;
export function infrastructurePage(item:Item,env?:string,project=item.project):Page {
  if(item.type==="environment") return {tab:"infra",mode:"compare",project,env:item.ops?.environment};
  return {tab:"infra",mode:operationMode(item),pick:item.id,project,env};
}

function matches(item:Item,query:string) {
  const ops=item.ops!;
  return !query || [item.label,item.file,item.project,ops.platform,ops.kind,ops.expression,ops.timeZone,ops.image,
    ...ops.hosts ?? [],...ops.keys ?? []].some(v=>v?.toLowerCase().includes(query));
}

export function InfrastructureWorkspace(props:Props) {
  const {catalog,page,move}=props;
  const index=useMemo(()=>indexInfrastructure(catalog,page.project),[catalog,page.project]);
  const projects=useMemo(()=>[...new Set([...catalog.nodes.values()].flatMap(n=>n.project ?? []))].sort(),[catalog]);
  const mode=modes.find(([id])=>id===page.mode)?.[0] ?? "runtime";
  const open=(next:Mode,project=page.project,env=page.env)=>move({tab:"infra",mode:next,project,env:next==="compare" && env==="*" ? undefined : env});
  const allEnvs=page.env && page.env!=="*" && !index.environments.includes(page.env) ? [page.env,...index.environments] : index.environments;
  return <>
    <div className="ops-tools">
      <Segments label={msg("Виды инфраструктуры")}>{modes.map(([id,label,icon])=>
        <Button key={id} aria-pressed={mode===id} onClick={()=>open(id)}><Icon name={icon}/>{label}</Button>)}</Segments>
      <Select label={msg("Вид инфраструктуры")} value={mode} onChange={e=>open(e.target.value as Mode)}>
        {modes.map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </Select>
      {mode!=="compare" && <Select label={msg("Окружение")} value={page.env ?? ""} onChange={e=>open(mode,page.project,e.target.value)}>
        <option value="">{msg("Все окружения")}</option>
        {allEnvs.map(env=><option key={env} value={env}>{env}</option>)}
        <option value="*">{msg("Без привязки")}</option>
      </Select>}
      {projects.length>0 && <Select label={msg("Проект инфраструктуры")} value={page.project ?? ""}
        onChange={e=>open(mode,e.target.value)}>
        <option value="">{msg("Все проекты")}</option>
        {page.project && !projects.includes(page.project) && <option value={page.project}>{page.project}{" "+msg("· нет в отчёте")}</option>}
        {projects.map(id=><option key={id} value={id}>{id}</option>)}
      </Select>}
      <IconButton variant="outline" name="list" label={msg("Каталог инфраструктуры")} onClick={()=>move({tab:"infra",mode:"list",project:page.project},false,{back:"К инфраструктуре",title:modes.find(([id])=>id===mode)![1]})}/>
    </div>
    {mode==="compare" ? <Comparison {...{page,index,move}}/> :
      <ResourceList key={JSON.stringify([mode,page.env,page.project])} {...props} {...{mode,index}}/>}
  </>;
}

function ResourceList({catalog,page,move,visit,index,mode,details}: Props & {index:Infrastructure;mode:OperationMode}) {
  const [limit,setLimit]=useState(restoredRows);
  const input=useRef<HTMLInputElement>(null);
  const list=useMemo(()=>index.items.filter(n=>operationMode(n)===mode && index.includes(n,page.env)),[index,page.env,mode]);
  const needle=page.match?.trim().toLowerCase() ?? "";
  const typeOf=(item:Item)=>mode==="schedules" ? item.ops?.kind ?? item.type : item.type;
  const types=new Map(list.map(n=>[typeOf(n),mode==="schedules" ? scheduleLabel(n) : typeLabel(n.type)]));
  const filtered=list.filter(n=>matches(n,needle) && (!page.group || typeOf(n)===page.group) &&
    (!page.status || page.status===n.ops?.state));
  const selected=page.pick ? filtered.find(n=>n.id===page.pick) : filtered[0];
  const filter=(patch:Partial<Page>,replace=false)=>{
    prior.current=undefined;
    setLimit(40);
    move({...page,root:undefined,pick:undefined,...patch},replace);
  };
  const reset=()=>move({tab:"infra",mode,env:page.env,project:page.project});
  const select=(node:Item)=>move({...page,root:undefined,pick:node.id});
  const inspect=(item:Item,line?:number)=>visit(item,line,selected);
  const leave=(next:Page)=>move(next,false,{back:"К ресурсу",title:selected ? caption(selected)+" · "+selected.label : questions[mode]});
  const follow=(node:Item,line?:number,onPath=false)=>{
    if(!node.ops) return inspect(node,line);
    const root=onPath ? page.root || selected?.id : undefined;
    if(filtered.includes(node) && (onPath || mode===operationMode(node))) {
      if(node!==selected) (onPath ? move : leave)({...page,pick:node.id,root});
    } else leave({...infrastructurePage(node,page.env,page.project ?? ""),root});
  };
  const panel=useRef<HTMLDivElement>(null);
  const side=useRef<HTMLDivElement>(null);
  const prior=useRef<string>(undefined);
  const count=Math.max(limit,restoredRows(),selected ? filtered.indexOf(selected)+1 : 0);
  useEffect(()=>{
    if (page.pick) {
      prior.current=page.pick;
      panel.current?.focus({preventScroll:true});
      side.current?.querySelector('[aria-current="true"]')?.scrollIntoView({block:"nearest"});
    } else if (prior.current) {
      [...side.current?.querySelectorAll<HTMLButtonElement>("[data-id]") ?? []].find(n=>n.dataset.id===prior.current)?.focus();
      prior.current=undefined;
    }
  },[page.pick]);
  const empty=!list.length && page.env ? msg("В этом окружении нет объектов раздела.") : !list.length ?
    msg("В снимке нет объектов раздела.") : msg("Ничего не найдено.");
  const placeholder={runtime:msg("Сервис, домен, образ…"),schedules:msg("Задача, выражение, зона…"),configuration:msg("Имя, ключ или файл…"),delivery:msg("Задание, образ, файл…")}[mode];
  return <div className={"data-area ops"+(page.pick?" has-pick":"")}>
    <div className="data-side" ref={side}>
      <div className="data-filters">
        <h2 className="ops-question">{questions[mode]}</h2>
        <SearchField input={input} label={msg("Поиск по инфраструктуре")} placeholder={placeholder}
          value={page.match ?? ""} change={match=>filter({match},true)}
          onKeyDown={e=>{
            if(e.nativeEvent.isComposing)return;
            if(e.key==="Enter" && filtered[0]) select(filtered[0]);
            if(e.key==="ArrowDown"){e.preventDefault();side.current?.querySelector<HTMLButtonElement>("[data-id]")?.focus();}
          }}/>
        <Select label={msg("Тип ресурса")} value={page.group ?? ""} onChange={e=>filter({group:e.target.value})}>
          <option value="">{msg("Все типы")}</option>{[...types].map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </Select>
        {mode==="schedules" && <Select label={msg("Состояние расписания")} value={page.status ?? ""} onChange={e=>filter({status:e.target.value})}>
          <option value="">{msg("Все состояния")}</option>{Object.entries(statusLabel).map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </Select>}
      </div>
      <div className="data-counter" role="status"><span>{mode==="schedules"?msg("Задачи"):msg("Ресурсы")}{page.env && " · "+envName(page.env)}</span><strong>{filtered.length}{" "+msg("из")+" "}{list.length}</strong></div>
      <div className="data-list" data-rows={count} key={[needle,page.group,page.status].join("|")}>
        {filtered.slice(0,count).map(node=>
          <Button key={node.id} data-id={node.id} aria-current={selected===node} onClick={()=>select(node)}>
            <Icon name={objectIcon(node)}/><span><strong>{node.label}</strong>
              <small>{[node.project,caption(node),!page.env && [...index.membership.get(node.id) ?? []].join(", ")].filter(Boolean).join(" · ")}</small>
              {node.ops?.state && node.ops.state!=="configured" && <span className="data-alert">{statusLabel[node.ops.state]}</span>}
            </span><Icon name="right"/>
          </Button>)}
        {count<filtered.length && <Button variant="link" onClick={()=>setLimit(count+40)}>{msg("Показать ещё")}</Button>}
        {!filtered.length && <div className="lib-empty"><p>{empty}</p>
          {!!list.length && <Button variant="link" onClick={reset}>{msg("Сбросить фильтры")}</Button>}
          {!list.length && !page.env && page.project && <Button variant="link" onClick={()=>move({tab:"infra",mode})}>{msg("Показать все проекты")}</Button>}
          {!list.length && !page.env && !page.project && <Button variant="link" onClick={()=>move({tab:"home"})}>{msg("К обзору системы")}</Button>}
          {!list.length && page.env && <Button variant="link" onClick={()=>move({tab:"infra",mode,project:page.project})}>{msg("Все окружения")}</Button>}
        </div>}
      </div>
    </div>
    {selected && details ? details :
    <div className="data-detail" ref={panel} key={selected?.id} tabIndex={-1}>
      <Button className="data-back" variant="link" onClick={()=>{setLimit(count);move({...page,root:undefined,pick:undefined});}}><Icon name="left"/>{msg("К списку")}</Button>
      {selected ? <InfrastructureDetails item={selected} env={page.env} anchor={page.root} {...{catalog,index,follow}} move={leave} visit={inspect}/> :
        page.pick ? <div className="lib-empty">{msg("Объект недоступен в этой области.")}<Button variant="link" onClick={reset}>{msg("Открыть список")}</Button></div> :
          <div className="data-blank"><Icon name="server" size={32}/>
            {list.length?msg("Измените запрос или тип ресурса."):page.env?msg("Выберите другое окружение или посмотрите все окружения."):msg("Проверьте состав проекта или выберите другой раздел.")}</div>}
    </div>}
  </div>;
}

function Comparison({page,index,move}:Pick<Props,"page"|"move"> & {index:Infrastructure}) {
  const [limit,setLimit]=useState(restoredRows);
  const envs=index.environments;
  const input=useRef<HTMLInputElement>(null);
  const left=page.env || (envs.includes("staging")?"staging":envs[0]);
  const right=page.to || (left!=="production" && envs.includes("production") ? "production" : envs.find(n=>n!==left));
  const rows=useMemo(()=>left && right ? compareEnvironments(index,left,right) : [],[index,left,right]);
  if (!left || !right || left===right || !envs.includes(left) || !envs.includes(right)) return <div className="lib-empty" role="status">
    {envs.length<2 ? msg("Для сравнения нужны два окружения в одном проекте или системе.") : left===right ? msg("Для сравнения выберите разные окружения.") : msg("Одно из окружений недоступно в снимке.")}
    {envs.length>=2 && <Button variant="link" onClick={()=>move({tab:"infra",mode:"compare",project:page.project})}>{msg("Выбрать доступные окружения")}</Button>}
    <Button variant="link" onClick={()=>move({tab:"infra",project:page.project})}>{msg("Открыть топологию")}</Button></div>;
  const matching=rows.filter(r=>[r.left,r.right].some(n=>n && matches(n,page.match?.trim().toLowerCase() ?? "")));
  const filtered=matching.filter(r=>page.status!=="changed" || r.changed);
  const change=(env:string,to:string)=>move({...page,env,to});
  const choose=(value:string,first:boolean)=><Select label={first ? msg("Первое окружение") : msg("Второе окружение")} value={value}
    onChange={e=>first ? change(e.target.value,right) : change(left,e.target.value)}>
    {envs.map(n=><option key={n} value={n} disabled={n===(first ? right : left)}>{n} · {rowsCount(n)}</option>)}
  </Select>;
  function rowsCount(env:string) {return index.items.filter(n=>index.includes(n,env)).length;}
  const cell=(item:Item | undefined,env:string)=>{
    if(!item) return <div className="ops-absent"><small>{env}</small>{msg("Нет в снимке")}</div>;
    const info=item.ops!;
    const summary=[info.replicas!==undefined && (msg("Реплик")+" ")+info.replicas,info.image,info.ports?.join(", "),info.hosts?.join(", "),
      info.expression,info.timeZone,info.state && statusLabel[info.state],info.keys?.join(", "),info.stage,
      info.checks?.join(", "),info.tls && "TLS",info.runner,info.minimum!==undefined && (msg("Мин.")+" ")+info.minimum,
      info.maximum!==undefined && (msg("Макс.")+" ")+info.maximum, info.concurrency,
      ...index.links(item,env).map(({peer})=>peer.label)].filter(Boolean);
    return <Button onClick={()=>move(infrastructurePage(item,env),false,{back:"К сравнению",title:left+(" "+msg("и")+" ")+right})}>
      <span><small>{env}</small>{[...new Set(summary)].join(" · ") || msg("Есть в снимке")}</span><Icon name="right"/>
    </Button>;
  };
  return <div className="ops-compare">
    <div className="ops-compare-tools">
      <div>{choose(left,true)}<IconButton label={msg("Поменять окружения")} name="swap" onClick={()=>change(right,left)}/>{choose(right,false)}</div>
      <SearchField input={input} label={msg("Поиск в сравнении")} placeholder={msg("Найти ресурс…")}
        value={page.match ?? ""} change={match=>move({...page,match},true)}/>
      <Button variant="outline" aria-pressed={page.status==="changed"} onClick={()=>move({...page,status:page.status ? undefined : "changed"})}>{msg("Только различия ·")+" "}{matching.filter(r=>r.changed).length}</Button>
    </div>
    <div className="ops-compare-body" data-rows={limit} key={[left,right,page.status,page.match].join("|")}>
      <h2>{msg("Чем отличаются окружения?")}</h2>
      <p>{msg("Сравниваются найденные объявления, связи и имена ключей. Значения переменных и секретов скрыты.")}</p>
      {!filtered.length && <div className="lib-empty">{msg("Нет подходящих объектов.")}{(page.status || page.match) && <Button variant="link" onClick={()=>move({...page,status:undefined,match:undefined})}>{msg("Сбросить фильтры")}</Button>}
      </div>}
      {filtered.slice(0,limit).map(r=>{
        const item=r.left ?? r.right!;
        return <div className={"ops-compare-row"+(r.changed?" diff":"")} key={r.id}>
          <div><Icon name={objectIcon(item)}/><span><strong>{item.label}</strong>
            <small>{[item.project,typeLabel(item.type),r.owner].filter(Boolean).join(" · ")}</small></span>
            {r.changed && <span className="lib-type medium">{r.left && r.right ? msg("Различия") : msg("Только в одном")}</span>}
          </div>
          {cell(r.left,left)}{cell(r.right,right)}
        </div>;
      })}
      {filtered.length>limit && <Button variant="link" onClick={()=>setLimit(limit+40)}>{msg("Показать ещё")}</Button>}
    </div>
  </div>;
}
