import { msg, locale } from "./i18n";
import { useMemo, useState } from "react";
import { operationMode, runtimePath, scheduleActions, scheduleSummary, type Infrastructure, type ScheduleState } from "../src/core/infrastructure";
import type { CatalogIndex, Item, Relation } from "../src/core/impact";
import { Icon } from "./icon";
import { Button } from "./ui";
import type { Page } from "./catalog";
import { ObjectRisks } from "./quality";
import { kinds, relations } from "./labels";

type Props = {
  catalog:CatalogIndex; index:Infrastructure; item:Item; env?:string; anchor?:string;
  visit:(n:Item,line?:number)=>void; follow:(n:Item,line?:number,onPath?:boolean)=>void; move:(p:Page)=>void;
};
export const statusLabel:Record<ScheduleState,string> = {
  suspended:msg("Приостановлено"),disabled:msg("Отключено"),conditional:msg("По условию"),unknown:msg("Неизвестно"),configured:msg("Настроено"),
};
const schedules:Record<string,string>={cron:"Cron",cronjob:"CronJob",interval:msg("Интервал"),timeout:msg("Таймер"),repeatable_job:msg("Повтор Bull")};
export const scheduleLabel=(n:Item)=>schedules[n.ops?.kind ?? ""] ?? msg("Расписание");
export const typeLabel=(type:string)=>type==="infrastructure_service" ? "Service" : type==="workflow" ? msg("Процесс CI") : kinds[type] ?? type;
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
  if (n.type==="scheduled_job") return scheduleLabel(n)+" · "+(expression(n) ?? msg("Неизвестно"));
  return n.ops?.init ? msg("Init-контейнер") : n.ops?.kind ?? typeLabel(n.type);
}
function expression(item:Item) {
  const ops=item.ops!;
  if (!ops.expression) return;
  if (ops.kind==="interval" || ops.kind==="timeout" || ops.every) {
    const ms=Number(ops.expression);
    return ms>0 && ms%60000===0 ? ms/60000+(" "+msg("мин")) : ms>0 && ms%1000===0 ? ms/1000+(" "+msg("с")) : ops.expression+(" "+msg("мс"));
  }
  return ops.expression;
}

export function InfrastructureDetails(props:Props) {
  const {item,env,index,visit,move,catalog}=props;
  const ops=item.ops!;
  const mode=operationMode(item);
  const shared=item.type==="container_image" || item.type==="environment_variable" || ops.platform==="github-action";
  const scope=env && env!=="*" ? env : [...index.membership.get(item.id) ?? []].join(", ");
  const file=item.file && !shared ? catalog.nodes.get((item.project?item.project+"::":"")+"file:"+
    (item.project && item.file.startsWith(item.project+"/") ? item.file.slice(item.project.length+1) : item.file)) : undefined;
  const origin=file?.type==="file" && file.project===item.project && file.file===item.file ? file : undefined;
  return <>
    <div className="ops-heading">
      <span className="lib-type">{item.type==="scheduled_job" ? scheduleLabel(item) : caption(item)}</span>
      {item.project && <strong>{item.project}</strong>}{ops.platform && <span>{ops.platform}</span>}
      <span>{scope ? (msg("Окружение ·")+" ")+scope : msg("Окружение не определено")}</span>
    </div>
    <div className="data-title"><div><h2>{item.label}</h2>
      {origin ? <Button className="ops-source" title={msg("Открыть связи файла")} variant="link" onClick={()=>visit(origin)}>
        <Icon name="file" size={15}/>{item.file}{item.line ? " · L"+item.line : ""}<Icon name="right" size={15}/></Button> :
        !shared && <small><Icon name="file" size={14}/>{item.file ?? msg("Файл неизвестен")}{item.line ? " · L"+item.line : ""}</small>}</div>
      <Button variant="outline" onClick={()=>visit(item)}><Icon name="list"/><span>{msg("Все связи")}</span></Button>
    </div>
    {mode==="schedules" ? <Job {...props}/> : <>
      {mode==="runtime" && <Runtime {...props}/>}
      <Facts item={item}/>
      <Neighbors {...props}/>
      {mode==="configuration" && <Configuration {...props}/>}
    </>}
    <ObjectRisks item={item} catalog={catalog} move={move}/>
    <div className="ops-foot">
      <Button variant="link" onClick={()=>move({tab:"map",root:item.id,project:item.project})}><Icon name="map"/>{msg("На карте")}</Button>
      <Button variant="link" onClick={()=>move({tab:"path",from:item.id,project:item.project})}><Icon name="path"/>{msg("Путь отсюда")}</Button>
    </div>
  </>;
}

const runtimeRoles:Record<string,string>={
  ingress:msg("Правила входа"), infrastructure_service:msg("Адрес сервиса"),
  deployment:msg("Настройки запуска"),container:msg("Процесс приложения"),
};
const runtimeNotes:Record<string,string>={
  ingress:msg("Здесь заданы правила входа. Сверьте адрес и целевой сервис."),
  infrastructure_service:msg("Сервис выбирает получателей. Проверьте порты и селекторы."),
  deployment:msg("Проверьте число реплик и состав контейнеров в шаблоне."),
  container:msg("Проверьте образ, порты и проверки готовности контейнера."),
};
function Runtime({item,index,env,follow,anchor,catalog}:Props) {
  const start=anchor ? catalog.nodes.get(anchor) : undefined;
  const original=start && start.project===item.project ? runtimePath(index,start,env) : [];
  const nodes=original.includes(item) ? original : runtimePath(index,item,env);
  const position=nodes.indexOf(item);
  return <>
    <div className="ops-path-title"><b>{msg("Связи по конфигурации")}</b>
      {nodes.length>1 && <span>{msg("Шаг")+" "}{position+1}{" "+msg("из")+" "}{nodes.length}</span>}</div>
    <div className="ops-path" role="group" aria-label={msg("Маршрут по конфигурации")}>
      {nodes.map((n,i)=><div key={n.id}>
        {i>0 && <Icon name="arrow" size={18}/>}
        <Button aria-pressed={item===n} onClick={()=>follow(n,undefined,true)}>
          <Icon name={objectIcon(n)} size={20}/>
          <small>{i+1} · {caption(n)}</small><strong>{n.label}</strong>
          <span>{n.ops?.init ? msg("Подготовка к запуску") : runtimeRoles[n.type]}</span>
        </Button>
      </div>)}
    </div>
    <p className="ops-guide">{item.ops?.init ? msg("Этот контейнер выполняет подготовку перед запуском приложения.") : runtimeNotes[item.type]}</p>
    <p className="data-note">{nodes.length===1 ? msg("Продолжение маршрута в снимке не найдено.") :
      msg("Показана одна цепочка из файлов проекта. Выберите шаг для разбора. Фактическое состояние окружения неизвестно.")}</p>
  </>;
}

function Facts({item}:{item:Item}) {
  const info=item.ops!;
  const facts:[string,string | number | undefined][]=[
    [msg("Домен"),info.hosts?.join(", ")],["TLS",info.tls ? msg("Указан") : undefined],
    [msg("Реплики"),info.replicas],[msg("Порты"),info.ports?.join(", ")],
    [item.type==="build_stage"?msg("Базовый образ"):msg("Образ"),info.image],
    [msg("Проверки"),info.checks?.join(", ")],[msg("Мин. реплик"),info.minimum],[msg("Макс. реплик"),info.maximum],
    [msg("События CI"),info.triggers?.join(", ")],[msg("Этап"),info.stage],[msg("Исполнитель"),info.runner],
    [msg("Позиция в Dockerfile"),info.order],[msg("Сборка"),info.localBuild ? msg("Локальная") : undefined],
  ];
  const present=facts.filter(([,value])=>value!==undefined && value!=="");
  return present.length ? <dl className="ops-facts">{present.map(([key,value])=>
    <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}</dl> : null;
}

function relationName(edge: Relation,reverse=false) {
  const incoming:Record<string,string>={uses:msg("Используется здесь"),contains:msg("Входит в состав"),depends_on:msg("Зависимый ресурс"),
    targets:msg("Получает трафик от"),exposes:msg("Принимает запросы через"),configures:msg("Настраивается через"),
    builds:msg("Собирается в"),publishes:msg("Публикуется в"),triggers:msg("Запускается из"),deploys:msg("Развёртывается из")};
  const outgoing:Record<string,string>={uses:msg("Использует"),contains:msg("Содержит"),depends_on:msg("Зависит от"),targets:msg("Направляет в"),
    exposes:msg("Направляет запросы в"),configures:msg("Настраивает"),builds:msg("Собирает"),triggers:msg("Запускает"),deploys:msg("Развёртывает")};
  return (reverse ? incoming : outgoing)[edge.type] ?? relations[edge.type] ?? edge.type;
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
    <h3>{delivery?msg("Связи поставки"):msg("Связанные ресурсы")}<small>{links.length}</small></h3>
    {links.slice(0,limit).map(({peer,edge,reverse})=>
      <Button className="lib-row" key={edge.id+reverse} onClick={()=>follow(peer)}>
        <Icon name={objectIcon(peer)}/><span><strong>{peer.label}</strong>
          <small>{[caption(peer),peer.ops?.environment,peer.ops?.image].filter(Boolean).join(" · ")}</small></span>
        <span className="ops-relation"><span aria-hidden>{reverse?"← ":"→ "}</span><span>{relationName(edge,reverse)}</span>{edge.inferred && (" "+msg("· предположение"))}</span><Icon name="right"/>
      </Button>)}
    {links.length>limit && <Button variant="link" onClick={()=>setLimit(limit+24)}>{msg("Ещё связи")}</Button>}
    {!links.length && <p className="data-note">{msg("В выбранной области связи с ресурсами не найдены.")}</p>}
    {delivery && <p className="data-note">{msg("По файлам сборки нельзя подтвердить успешный выпуск или запуск.")}</p>}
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
      <h3>{msg("Ключи")}<small>{keys.length}</small></h3>
      <div className="ops-keys">{keys.map(k=><code key={k}>{k}</code>)}{!keys.length && msg("Имена ключей неизвестны.")}</div>
    </>}
    {item.type==="environment_variable" && <><h3>{msg("Объявления и обращения в коде")}<small>{sources.length}</small></h3>
      {sources.map(({peer,edge})=><Button key={edge.id} className="lib-row" onClick={()=>visit(peer,edge.lines?.[0])}>
        <Icon name={peer.type==="method"?"call":"file"}/><span>{peer.label}
          <small>{edge.declaration?.example ? edge.declaration.required ? msg("Пример без значения") : msg("Файл примера") :
            peer.type==="method" ? msg("Код проекта · окружение не проверено") : msg("Файл переменных")}
            {edge.lines?.[0] ? " · L"+edge.lines[0] : ""}</small></span><Icon name="right"/>
      </Button>)}
      {!sources.length && <p className="data-note">{msg("Отдельных объявлений и обращений в коде не найдено.")}</p>}
    </>}
    <p className="data-note">{ops.sensitive && (msg("Возможно, это секрет.")+" ")}{msg("Значения переменных и секретов скрыты.")}</p>
  </section>;
}

function Job({item,catalog,follow,visit}:Props) {
  const ops=item.ops!;
  const [limit,setLimit]=useState(12);
  const {steps,limited}=useMemo(()=>scheduleActions(catalog,item),[catalog,item]);
  const summary=scheduleSummary(ops,locale);
  const timed=ops.kind==="interval" || ops.kind==="timeout" || ops.every;
  const label=ops.kind==="interval" || ops.every ? msg("Период") : ops.kind==="timeout" ? msg("Задержка") : msg("Выражение");
  return <>
    {summary && <div className="ops-summary"><Icon name="clock"/>{summary}</div>}
    <div className="ops-job">
      <div><small>{label}</small><strong>{expression(item) ?? msg("Неизвестно")}</strong></div>
      {!timed && <div><small>{msg("Часовой пояс")}</small><strong>{ops.timeZone ?? msg("Не указан")}</strong></div>}
      <div><small>{msg("В конфигурации")}</small>
        <span className={"lib-type"+(ops.state==="configured" ? "" : " medium")}>{statusLabel[ops.state ?? "unknown"]}</span></div>
      {ops.concurrency && <div><small>{msg("Параллельность")}</small><strong>{ops.concurrency}</strong></div>}
    </div>
    <p className="data-note">{msg("Фактические запуски и результаты выполнения неизвестны.")}</p>
    <section className="ops-links">
      <h3>{msg("Действия задачи")}<small>{steps.length}{limited && "+"}</small></h3>
      {!steps.length && <p>{msg("Обработчик или контейнер не определён.")}</p>}
      {steps.slice(0,limit).map(({from,item:peer,edge,depth})=>{
        const site=from.type==="method" ? edge.lines?.[0] : undefined;
        return <div className="ops-action" key={edge.id+"-"+depth+"-"+from.id}>
          <Button className="lib-row" onClick={()=>peer.type==="method" ? visit(peer,peer.line) : follow(peer)}>
            <Icon name={objectIcon(peer)}/><span><strong>{peer.label}</strong>
              <small>{[depth ? from.label : undefined,relationName(edge),edge.conditional && msg("По условию"),edge.inferred && msg("Предположение")].filter(Boolean).join(" · ")}</small>
            </span><Icon name="right"/>
          </Button>
          {site && <Button variant="link" aria-label={(msg("Открыть строку")+" ")+site+(" "+msg("в")+" ")+from.label} onClick={()=>visit(from,site)}><Icon name="call"/>L{site}</Button>}
        </div>;
      })}
      {steps.length>limit && <Button variant="link" onClick={()=>setLimit(limit+12)}>{msg("Ещё действия")}</Button>}
      {limited && <p className="data-note">{msg("Достигнут предел обхода. Откройте путь от выбранного объекта.")}</p>}
      {steps.length>0 && <p className="data-note">{msg("Связи сгруппированы по глубине вызова. Порядок выполнения может отличаться.")}</p>}
    </section>
  </>;
}
