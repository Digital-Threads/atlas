import { useEffect, useMemo, useRef, useState } from "react";
import type { CatalogIndex, Item } from "../src/core/impact";
import { compareEnvironments, indexInfrastructure, operationMode, type Infrastructure, type OperationMode } from "../src/core/infrastructure";
import type { Page } from "./catalog";
import { Icon } from "./icon";
import { Button, IconButton, Segments, Select } from "./ui";
import { InfrastructureDetails, objectIcon, caption, scheduleLabel, statusLabel, typeLabel } from "./infrastructure-details";
import "./infrastructure.css";

const modes = [["runtime","Топология","server"],["schedules","Расписания","clock"],["delivery","Сборка и CI","box"],
  ["configuration","Конфигурация","config"],["compare","Сравнение","compare"]] as const;
type Mode = OperationMode | "compare";
type Props = {catalog:CatalogIndex;page:Page;move:(page:Page,replace?:boolean)=>void;visit:(item:Item,line?:number)=>void};
const envName = (env:string)=>env==="*" ? "Без привязки" : env;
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
      <Segments label="Виды инфраструктуры">{modes.map(([id,label,icon])=>
        <Button key={id} aria-pressed={mode===id} onClick={()=>open(id)}><Icon name={icon}/>{label}</Button>)}</Segments>
      <Select label="Вид инфраструктуры" value={mode} onChange={e=>open(e.target.value as Mode)}>
        {modes.map(([id,label])=><option key={id} value={id}>{label}</option>)}
      </Select>
      {mode!=="compare" && <Select label="Окружение" value={page.env ?? ""} onChange={e=>open(mode,page.project,e.target.value)}>
        <option value="">Все окружения</option>
        {allEnvs.map(env=><option key={env} value={env}>{env}</option>)}
        <option value="*">Без привязки</option>
      </Select>}
      {projects.length>0 && <Select label="Проект инфраструктуры" value={page.project ?? ""}
        onChange={e=>open(mode,e.target.value)}>
        <option value="">Все проекты</option>{projects.map(id=><option key={id} value={id}>{id}</option>)}
      </Select>}
      <IconButton variant="outline" name="list" label="Каталог инфраструктуры" onClick={()=>move({tab:"infra",mode:"list",project:page.project})}/>
    </div>
    {mode==="compare" ? <Comparison {...{page,index,move}}/> :
      <ResourceList key={JSON.stringify([mode,page.env,page.project])} {...props} {...{mode,index}}/>}
  </>;
}

function ResourceList({catalog,page,move,visit,index,mode}: Props & {index:Infrastructure;mode:OperationMode}) {
  const [limit,setLimit]=useState(40);
  const list=useMemo(()=>index.items.filter(n=>operationMode(n)===mode && index.includes(n,page.env)),[index,page.env,mode]);
  const needle=page.match?.trim().toLowerCase() ?? "";
  const typeOf=(item:Item)=>mode==="schedules" ? item.ops?.kind ?? item.type : item.type;
  const types=new Map(list.map(n=>[typeOf(n),mode==="schedules" ? scheduleLabel(n) : typeLabel(n.type)]));
  const filtered=list.filter(n=>matches(n,needle) && (!page.group || typeOf(n)===page.group) &&
    (!page.status || page.status===n.ops?.state));
  const selected=page.pick ? filtered.find(n=>n.id===page.pick) : filtered[0];
  const filter=(patch:Partial<Page>,replace=false)=>{
    setLimit(40);
    move({...page,pick:undefined,...patch},replace);
  };
  const reset=()=>move({tab:"infra",mode,env:page.env,project:page.project});
  const follow=(node:Item,line?:number)=>{
    if (!node.ops) return visit(node,line);
    if (filtered.includes(node)) move({...page,pick:node.id});
    else move(infrastructurePage(node,page.env,page.project ?? ""));
  };
  const panel=useRef<HTMLDivElement>(null);
  const side=useRef<HTMLDivElement>(null);
  const prior=useRef<string>(undefined);
  const count=Math.max(limit,selected ? filtered.indexOf(selected)+1 : 0);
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
  const empty=!list.length && page.env ? "В этом окружении нет объектов раздела." : !list.length ?
    "В снимке нет объектов раздела." : "Ничего не найдено.";
  const placeholder={runtime:"Сервис, домен, образ…",schedules:"Задача, выражение, зона…",configuration:"Имя, ключ или файл…",delivery:"Задание, образ, файл…"}[mode];
  return <div className={"data-area ops"+(page.pick?" has-pick":"")}>
    <div className="data-side" ref={side}>
      <div className="data-filters">
        <label><Icon name="search"/><input type="search" aria-label="Поиск по инфраструктуре" placeholder={placeholder}
          value={page.match ?? ""} onChange={e=>filter({match:e.target.value},true)}
          onKeyDown={e=>{if(e.key==="Enter" && filtered[0]) follow(filtered[0]);}}/></label>
        <Select label="Тип ресурса" value={page.group ?? ""} onChange={e=>filter({group:e.target.value})}>
          <option value="">Все типы</option>{[...types].map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </Select>
        {mode==="schedules" && <Select label="Состояние расписания" value={page.status ?? ""} onChange={e=>filter({status:e.target.value})}>
          <option value="">Все состояния</option>{Object.entries(statusLabel).map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </Select>}
      </div>
      <div className="data-counter" role="status"><span>{page.env ? envName(page.env) : "Все окружения"}</span><strong>{filtered.length} из {list.length}</strong></div>
      <div className="data-list" key={[needle,page.group,page.status].join("|")}>
        {filtered.slice(0,count).map(node=>
          <Button key={node.id} data-id={node.id} aria-current={selected===node} onClick={()=>follow(node)}>
            <Icon name={objectIcon(node)}/><span><strong>{node.label}</strong>
              <small>{[node.project,caption(node),!page.env && node.ops?.environment].filter(Boolean).join(" · ")}</small>
              {node.ops?.state && node.ops.state!=="configured" && <span className="data-alert">{statusLabel[node.ops.state]}</span>}
            </span><Icon name="right"/>
          </Button>)}
        {count<filtered.length && <Button variant="link" onClick={()=>setLimit(count+40)}>Показать ещё</Button>}
        {!filtered.length && <div className="lib-empty">{empty}
          {!!list.length && <Button variant="link" onClick={reset}>Сбросить фильтры</Button>}
          {!list.length && page.env && <Button variant="link" onClick={()=>move({tab:"infra",mode,project:page.project})}>Все окружения</Button>}
        </div>}
      </div>
    </div>
    <div className="data-detail" ref={panel} key={selected?.id} tabIndex={-1}>
      <Button className="data-back" variant="link" onClick={()=>move({...page,pick:undefined})}><Icon name="left"/>К списку</Button>
      {selected ? <InfrastructureDetails item={selected} env={page.env} {...{catalog,index,follow,move,visit}}/> :
        page.pick ? <div className="lib-empty">Объект недоступен в этой области.<Button variant="link" onClick={reset}>Открыть список</Button></div> :
          <div className="data-blank"><Icon name="server" size={32}/>Выберите другой фильтр или раздел</div>}
    </div>
  </div>;
}

function Comparison({page,index,move}:Pick<Props,"page"|"move"> & {index:Infrastructure}) {
  const [limit,setLimit]=useState(40);
  const envs=index.environments;
  const left=page.env || (envs.includes("staging")?"staging":envs[0]);
  const right=page.to || (left!=="production" && envs.includes("production") ? "production" : envs.find(n=>n!==left));
  const rows=useMemo(()=>left && right ? compareEnvironments(index,left,right) : [],[index,left,right]);
  if (!left || !right || !envs.includes(left) || !envs.includes(right)) return <div className="lib-empty" role="status">
    {envs.length<2 ? "Для сравнения нужны два окружения в одном проекте или системе." : "Одно из окружений недоступно в снимке."}
    {envs.length>=2 && <Button variant="link" onClick={()=>move({tab:"infra",mode:"compare",project:page.project})}>Выбрать доступные окружения</Button>}
    <Button variant="link" onClick={()=>move({tab:"infra",project:page.project})}>Открыть топологию</Button></div>;
  const matching=rows.filter(r=>[r.left,r.right].some(n=>n && matches(n,page.match?.trim().toLowerCase() ?? "")));
  const filtered=matching.filter(r=>page.status!=="changed" || r.changed);
  const change=(env:string,to:string)=>move({...page,env,to});
  const choose=(value:string,first:boolean)=><Select label={first ? "Первое окружение" : "Второе окружение"} value={value}
    onChange={e=>first ? change(e.target.value,right) : change(left,e.target.value)}>
    {envs.map(n=><option key={n} value={n} disabled={n===(first ? right : left)}>{n} · {rowsCount(n)}</option>)}
  </Select>;
  function rowsCount(env:string) {return index.items.filter(n=>index.includes(n,env)).length;}
  const cell=(item:Item | undefined,env:string)=>{
    if(!item) return <div className="ops-absent"><small>{env}</small>Нет в снимке</div>;
    const info=item.ops!;
    const summary=[info.replicas!==undefined && "Реплик "+info.replicas,info.image,info.ports?.join(", "),info.hosts?.join(", "),
      info.expression,info.timeZone,info.state && statusLabel[info.state],info.keys?.join(", "),info.stage,
      info.checks?.join(", "),info.tls && "TLS",info.runner,info.minimum!==undefined && "Мин. "+info.minimum,
      info.maximum!==undefined && "Макс. "+info.maximum, info.concurrency,
      ...index.links(item,env).map(({peer})=>peer.label)].filter(Boolean);
    return <Button onClick={()=>move(infrastructurePage(item,env))}>
      <span><small>{env}</small>{[...new Set(summary)].join(" · ") || "Есть в снимке"}</span><Icon name="right"/>
    </Button>;
  };
  return <div className="ops-compare">
    <div className="ops-compare-tools">
      <div>{choose(left,true)}<IconButton label="Поменять окружения" name="swap" onClick={()=>change(right,left)}/>{choose(right,false)}</div>
      <label><Icon name="search"/><input type="search" aria-label="Поиск в сравнении" placeholder="Найти ресурс…"
        value={page.match ?? ""} onChange={e=>move({...page,match:e.target.value},true)}/></label>
      <Button variant="outline" aria-pressed={page.status==="changed"} onClick={()=>move({...page,status:page.status ? undefined : "changed"})}>
        Только различия · {matching.filter(r=>r.changed).length}</Button>
    </div>
    <div className="ops-compare-body" key={[left,right,page.status,page.match].join("|")}>
      <p>Сравниваются найденные объявления, связи и имена ключей. Значения переменных и секретов скрыты.</p>
      {!filtered.length && <div className="lib-empty">Нет подходящих объектов.</div>}
      {filtered.slice(0,limit).map(r=>{
        const item=r.left ?? r.right!;
        return <div className={"ops-compare-row"+(r.changed?" diff":"")} key={r.id}>
          <div><Icon name={objectIcon(item)}/><span><strong>{item.label}</strong>
            <small>{[item.project,typeLabel(item.type),r.owner].filter(Boolean).join(" · ")}</small></span>
            {r.changed && <span className="lib-type medium">{r.left && r.right ? "Различия" : "Только в одном"}</span>}
          </div>
          {cell(r.left,left)}{cell(r.right,right)}
        </div>;
      })}
      {filtered.length>limit && <Button variant="link" onClick={()=>setLimit(limit+40)}>Показать ещё</Button>}
    </div>
  </div>;
}
