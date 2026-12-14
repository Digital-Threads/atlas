import { useMemo, useState } from "react";
import { operationMode, runtimePath, scheduleActions, scheduleSummary, type Infrastructure, type ScheduleState } from "../src/core/infrastructure";
import type { CatalogIndex, Item, Relation } from "../src/core/impact";
import { Icon } from "./icon";
import { Button } from "./ui";
import type { Page } from "./catalog";
import { kinds, relations } from "./labels";

type Props = {
  catalog:CatalogIndex; index:Infrastructure; item:Item; env?:string;
  visit:(n:Item,line?:number)=>void; follow:(n:Item,line?:number)=>void; move:(p:Page)=>void;
};
export const statusLabel:Record<ScheduleState,string> = {
  suspended:"Приостановлено",disabled:"Отключено",conditional:"По условию",unknown:"Неизвестно",configured:"Настроено",
};
const schedules:Record<string,string>={cron:"Cron",cronjob:"CronJob",interval:"Интервал",timeout:"Таймер",repeatable_job:"Повтор Bull"};
export const scheduleLabel=(n:Item)=>schedules[n.ops?.kind ?? ""] ?? "Расписание";
export const typeLabel=(type:string)=>type==="infrastructure_service" ? "Service" : type==="workflow" ? "Процесс CI" : kinds[type] ?? type;
export function objectIcon(n:Item) {
  switch(n.type){
    case "ingress": return "external";
    case "infrastructure_service": return "handler";
    case "deployment": return "server";
    case "scheduled_job": return "clock";
    case "secret": return "key";
    case "environment_variable": case "config": case "config_map": return "config";
    case "workflow": case "pipeline_job": return "path";
    case "method": return "call";
    case "table": return "read";
    case "external_api": return "external";
    case "queue": return "publish";
    default: return "box";
  }
}
export function caption(n:Item) {
  if (n.type==="scheduled_job") return scheduleLabel(n)+" · "+(expression(n) ?? "Неизвестно");
  return n.ops?.init ? "Init-контейнер" : n.ops?.kind ?? typeLabel(n.type);
}
function expression(item:Item) {
  const ops=item.ops!;
  if (!ops.expression) return;
  if (ops.kind==="interval" || ops.kind==="timeout" || ops.every) {
    const ms=Number(ops.expression);
    return ms>0 && ms%60000===0 ? ms/60000+" мин" : ms>0 && ms%1000===0 ? ms/1000+" с" : ops.expression+" мс";
  }
  return ops.expression;
}

export function InfrastructureDetails(props:Props) {
  const {item,env,index,visit,move}=props;
  const ops=item.ops!;
  const mode=operationMode(item);
  const shared=item.type==="container_image" || item.type==="environment_variable" || ops.platform==="github-action";
  const scope=env && env!=="*" ? env : [...index.membership.get(item.id) ?? []].join(", ");
  return <>
    <div className="ops-heading">
      <span className="lib-type">{item.type==="scheduled_job" ? scheduleLabel(item) : caption(item)}</span>
      {item.project && <strong>{item.project}</strong>}{ops.platform && <span>{ops.platform}</span>}
      {scope && <span>{scope}</span>}
    </div>
    <div className="data-title"><div><h2>{item.label}</h2>
      {!shared && <small><Icon name="file" size={14}/>{item.file ?? "Файл неизвестен"}{item.line ? " · L"+item.line : ""}</small>}</div>
      <Button variant="outline" title="В каталоге" aria-label="В каталоге" onClick={()=>visit(item)}><Icon name="list"/><span>В каталоге</span></Button>
    </div>
    {mode==="schedules" ? <Job {...props}/> : <>
      {mode==="runtime" && <Runtime {...props}/>}
      <Facts item={item}/>
      <Neighbors {...props}/>
      {mode==="configuration" && <Configuration {...props}/>}
    </>}
    <div className="ops-foot">
      <Button variant="link" onClick={()=>move({tab:"map",root:item.id,project:item.project})}><Icon name="map"/>На карте</Button>
      <Button variant="link" onClick={()=>move({tab:"path",from:item.id,project:item.project})}><Icon name="path"/>Путь отсюда</Button>
    </div>
  </>;
}

function Runtime({item,index,env,follow}:Props) {
  const nodes=runtimePath(index,item,env);
  return <>
    <div className="ops-path" aria-label="Маршрут по конфигурации">
      {nodes.map((n,i)=><div key={n.id}>
        {i>0 && <Icon name="arrow" size={18}/>}
        <Button aria-pressed={item===n} onClick={()=>follow(n)}>
          <Icon name={objectIcon(n)} size={22}/><small>{caption(n)}</small><strong>{n.label}</strong>
        </Button>
      </div>)}
    </div>
    <p className="data-note">{nodes.length===1 ? "Продолжение маршрута в снимке не найдено." :
      "Показан один маршрут по объявлениям. Все найденные связи выбранного объекта перечислены ниже."}</p>
  </>;
}

function Facts({item}:{item:Item}) {
  const info=item.ops!;
  const facts:[string,string | number | undefined][]=[
    ["Домен",info.hosts?.join(", ")],["TLS",info.tls ? "Указан" : undefined],
    ["Реплики",info.replicas],["Порты",info.ports?.join(", ")],
    [item.type==="build_stage"?"Базовый образ":"Образ",info.image],
    ["Проверки",info.checks?.join(", ")],["Мин. реплик",info.minimum],["Макс. реплик",info.maximum],
    ["События CI",info.triggers?.join(", ")],["Этап",info.stage],["Исполнитель",info.runner],
    ["Позиция в Dockerfile",info.order],["Сборка",info.localBuild ? "Локальная" : undefined],
  ];
  const present=facts.filter(([,value])=>value!==undefined && value!=="");
  return present.length ? <dl className="ops-facts">{present.map(([key,value])=>
    <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl> : null;
}

function relationName(edge: Relation,reverse=false) {
  const incoming:Record<string,string>={uses:"Использует",contains:"В составе",depends_on:"Зависит от объекта",
    targets:"Направляет трафик",exposes:"Открывает доступ",configures:"Связано с настройками",
    builds:"Собирает",publishes:"Публикует",triggers:"Запускает",deploys:"Развёртывает"};
  return (reverse && incoming[edge.type]) || relations[edge.type] || edge.type;
}

function Neighbors({item,env,index,follow}:Props) {
  const [limit,setLimit]=useState(24);
  const links=[...index.links(item,env).map(r=>({...r,reverse:false})),
    ...index.links(item,env,true).map(r=>({...r,reverse:true}))];
  const delivery=operationMode(item)==="delivery";
  if (delivery) {
    const sequence=["contains","depends_on","uses","builds","publishes","deploys"];
    links.sort((a,b)=>sequence.indexOf(a.edge.type)-sequence.indexOf(b.edge.type) || a.peer.label.localeCompare(b.peer.label));
  }
  return <section className="ops-links">
    <h3>{delivery?"Связи поставки":"Связанные ресурсы"}<small>{links.length}</small></h3>
    {links.slice(0,limit).map(({peer,edge,reverse})=>
      <Button className="lib-row" key={edge.id+reverse} onClick={()=>follow(peer)}>
        <Icon name={objectIcon(peer)}/><span><strong>{peer.label}</strong>
          <small>{[caption(peer),peer.ops?.environment,peer.ops?.image].filter(Boolean).join(" · ")}</small></span>
        <span className="ops-relation">{relationName(edge,reverse)}</span><Icon name="right"/>
      </Button>)}
    {links.length>limit && <Button variant="link" onClick={()=>setLimit(limit+24)}>Ещё связи</Button>}
    {!links.length && <p className="data-note">В выбранной области связи с ресурсами не найдены.</p>}
    {delivery && <p className="data-note">По файлам сборки нельзя подтвердить успешный выпуск или запуск.</p>}
  </section>;
}

function Configuration({item,catalog,visit,env}:Props) {
  const ops=item.ops!;
  const refs=catalog.incoming.get(item.id) ?? [];
  const keys=ops.keys ?? [];
  const sources=refs.flatMap(edge=>{
    const peer=catalog.nodes.get(edge.from);
    if(!peer || peer.project!==item.project) return [];
    if(peer.type==="method" && edge.type==="uses") return [{peer,edge}];
    if(peer.type==="file" && edge.declaration && (!env || (env==="*" ? !edge.declaration.environment : edge.declaration.environment===env))) return [{peer,edge}];
    return [];
  });
  return <section className="ops-config">
    {(keys.length>0 || ["config_map","secret"].includes(item.type)) && <>
      <h3>Ключи<small>{keys.length}</small></h3>
      <div className="ops-keys">{keys.map(k=><code key={k}>{k}</code>)}{!keys.length && "Имена ключей неизвестны."}</div>
    </>}
    {item.type==="environment_variable" && <><h3>Объявления и обращения в коде<small>{sources.length}</small></h3>
      {sources.map(({peer,edge})=><Button key={edge.id} className="lib-row" onClick={()=>visit(peer,edge.lines?.[0])}>
        <Icon name={peer.type==="method"?"call":"file"}/><span>{peer.label}
          <small>{edge.declaration?.example ? edge.declaration.required ? "Пример без значения" : "Файл примера" :
            peer.type==="method" ? "Код проекта · окружение не проверено" : "Файл переменных"}
            {edge.lines?.[0] ? " · L"+edge.lines[0] : ""}</small></span><Icon name="right"/>
      </Button>)}
      {!sources.length && <p className="data-note">Отдельных объявлений и обращений в коде не найдено.</p>}
    </>}
    <p className="data-note">{ops.sensitive && "Возможно, это секрет. "}Значения переменных и секретов скрыты.</p>
  </section>;
}

function Job({item,catalog,follow,visit}:Props) {
  const ops=item.ops!;
  const [limit,setLimit]=useState(12);
  const {steps,limited}=useMemo(()=>scheduleActions(catalog,item),[catalog,item]);
  const summary=scheduleSummary(ops);
  const timed=ops.kind==="interval" || ops.kind==="timeout" || ops.every;
  const label=ops.kind==="interval" || ops.every ? "Период" : ops.kind==="timeout" ? "Задержка" : "Выражение";
  return <>
    {summary && <div className="ops-summary"><Icon name="clock"/>{summary}</div>}
    <div className="ops-job">
      <div><small>{label}</small><strong>{expression(item) ?? "Неизвестно"}</strong></div>
      {!timed && <div><small>Часовой пояс</small><strong>{ops.timeZone ?? "Не указан"}</strong></div>}
      <div><small>В конфигурации</small>
        <span className={"lib-type"+(ops.state==="configured" ? "" : " medium")}>{statusLabel[ops.state ?? "unknown"]}</span></div>
      {ops.concurrency && <div><small>Параллельность</small><strong>{ops.concurrency}</strong></div>}
    </div>
    <p className="data-note">Фактические запуски и результаты выполнения неизвестны.</p>
    <section className="ops-links">
      <h3>Действия задачи<small>{steps.length}{limited && "+"}</small></h3>
      {!steps.length && <p>Обработчик или контейнер не определён.</p>}
      {steps.slice(0,limit).map(({from,item:peer,edge,depth})=>{
        const site=from.type==="method" ? edge.lines?.[0] : undefined;
        return <div className="ops-action" key={edge.id+"-"+depth+"-"+from.id}>
          <Button className="lib-row" onClick={()=>peer.type==="method" ? visit(peer,peer.line) : follow(peer)}>
            <Icon name={objectIcon(peer)}/><span><strong>{peer.label}</strong>
              <small>{[depth ? from.label : undefined,relationName(edge),edge.conditional && "По условию",edge.inferred && "Предположение"].filter(Boolean).join(" · ")}</small>
            </span><Icon name="right"/>
          </Button>
          {site && <Button variant="link" aria-label={"Открыть строку "+site+" в "+from.label} onClick={()=>visit(from,site)}><Icon name="call"/>L{site}</Button>}
        </div>;
      })}
      {steps.length>limit && <Button variant="link" onClick={()=>setLimit(limit+12)}>Ещё действия</Button>}
      {limited && <p className="data-note">Достигнут предел обхода. Откройте путь от выбранного объекта.</p>}
      {steps.length>0 && <p className="data-note">Связи сгруппированы по глубине вызова. Порядок выполнения может отличаться.</p>}
    </section>
  </>;
}
