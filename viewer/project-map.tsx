import {deploymentTitle,registrationIssue,ReviewGroups,reviewKey} from "./review-evidence";
import { msg, locale } from "./i18n";
import { callSite, serviceTitle, involvesProject } from "./topology";
import { RequestPreview } from "./request-preview";
import type { RequestIndex } from "../src/core/request-flow";
import { useMemo, useRef, useState } from "react";
import type { CatalogIndex, Item } from "../src/core/impact";
import type { WorkspaceSnapshot, WorkspaceLink } from "../src/core/types";
import type { Page } from "./catalog";
import { Icon } from "./icon";
import { Button, SearchField, Select } from "./ui";
import { declaredModule, statuses } from "./labels";
import "./project-map.css";

type Move=(page:Page,replace?:boolean)=>void;
const categories=[
  ["route","HTTP","flows"],["graphql_operation","GraphQL","flows"],["rpc_contract",msg("Контракты gRPC"),"flows"],
  ["queue",msg("Очереди"),"flows"],["message_topic",msg("События"),"flows"],["scheduled_job",msg("Расписания"),"flows"],
  ["table",msg("Таблицы"),"data"],["controller",msg("Контроллеры"),"code"],["service",msg("Сервисы"),"code"],
  ["module",msg("Модули"),"modules"],["deployment",msg("Развёртывания"),"infra"],["workflow",msg("Процессы CI"),"infra"],
  ["file",msg("Файлы"),"code"],
] as const;
const lanes=[
  [msg("HTTP и GraphQL"),"handler"],[msg("Контракты и сообщения"),"publish"],[msg("Хранение данных"),"read"],
  [msg("Остальные проекты"),"folder"],[msg("Недоступны"),"warn"],
] as const;

function inventory(ws:WorkspaceSnapshot,catalog:CatalogIndex) {
  const groups=new Map(ws.projects.map(p=>[p.id,new Map<string,Item[]>()]));
  for(const node of catalog.nodes.values()){
    const group=node.project && groups.get(node.project);
    if(!group || node.serviceReference || (node.type==="module" && !declaredModule(node)))continue;
    let list=group.get(node.type);
    if(!list)group.set(node.type,list=[]);
    list.push(node);
  }
  return ws.projects.map(p=>{
    const group=groups.get(p.id)!;
    const entries=(group.get("route")?.length??0)+(group.get("graphql_operation")?.length??0);
    const lane=!p.available?4:entries?0:group.has("rpc_contract")||group.has("queue")||group.has("message_topic")?1:group.has("table")?2:3;
    const stats=categories.flatMap(([type,label,tab])=>{
      const count=group.get(type)?.length??0;
      return count?[{type,label,tab,count}]:[];
    });
    return {...p,lane,entries,stats};
  }).sort((a,b)=>a.lane-b.lane || b.entries-a.entries || b.files-a.files || a.id.localeCompare(b.id));
}

// Compare local evidence only. Never add these matches to the path graph.
function topicMatches(catalog:CatalogIndex) {
  type End={method:Item;topic:Item};
  const groups=new Map<string,{send:End[];receive:End[]}>();
  for(const topic of catalog.nodes.values()) {
    if(topic.type!=="message_topic" || !topic.project || !topic.label)continue;
    const incoming=catalog.incoming.get(topic.id) ?? [];
    const brokers=incoming.filter(e=>e.type==="contains" && catalog.nodes.get(e.from)?.type==="message_broker");
    if(brokers.length!==1 || catalog.nodes.get(brokers[0].from)?.label!=="Kafka")continue;
    let group=groups.get(topic.label);
    if(!group)groups.set(topic.label,group={send:[],receive:[]});
    for(const edge of incoming){
      const method=catalog.nodes.get(edge.from);
      if(edge.type==="publishes_to" && method?.project===topic.project)group.send.push({method,topic});
    }
    for(const edge of catalog.outgoing.get(topic.id)??[]){
      const method=catalog.nodes.get(edge.to);
      if(edge.type==="delivers_to" && method?.project===topic.project)group.receive.push({method,topic});
    }
  }
  return groups;
}

export function MessageMatches({catalog,links,move,compact=false,project}:{
  catalog:CatalogIndex;links:WorkspaceLink[];move:Move;compact?:boolean;project?:string
}) {
  const topics=useMemo(()=>topicMatches(catalog),[catalog]);
  const [expanded,setExpanded]=useState(false);
  const matches=useMemo(()=>{
    const confirmed=new Set(links.filter(l=>l.protocol==="kafka" && l.status==="linked")
      .map(l=>JSON.stringify([l.channel && catalog.nodes.get(l.channel.id)?.label || l.operation,l.caller,l.handler])));
    return [...topics].flatMap(([name,g])=>{
      const sameReceivers=new Map<string,typeof g>();
      for (const source of g.send) {
        const receive=g.receive.filter(dest=>dest.method.project!==source.method.project &&
          (!project || project===source.method.project || project===dest.method.project) &&
          !confirmed.has(JSON.stringify([name,source.method.id,dest.method.id])));
        if (!receive.length) continue;
        const key=JSON.stringify(receive.map(e=>e.method.id));
        const group=sameReceivers.get(key) ?? {send:[],receive};
        group.send.push(source);
        sameReceivers.set(key,group);
      }
      return [...sameReceivers.values()].map(group=>({name,...group}));
    });
  },[catalog,topics,project,links]);
  if(!matches.length)return null;
  const names=new Set(matches.map(m=>m.name)).size;
  if(compact)return <Button variant="link" className="topic-open" onClick={()=>move({tab:"map",mode:"projects",project})}>
    <Icon name="publish"/>{msg("Совпадения по имени Kafka-топика ·")+" "}{names}<Icon name="right"/></Button>;
  return <div className="topic-matches">
    <div><strong>{msg("Совпадения по имени Kafka-топика ·")+" "}{names}</strong>
      <p>{msg("В разных проектах совпало имя в коде. Проверьте кластер и префикс окружения. Доставка сообщения не подтверждена.")}</p>
      {matches.some(m=>m.name.includes("${KAFKA_ENV_PREFIX}")) &&
        <p>{msg("К имени добавляется префикс при запуске. Сравните итоговые имена в обоих сервисах.")}</p>}</div>
    {matches.slice(0,expanded?matches.length:2).map((group,i)=><div className="topic-chain" key={i}>
      {(["send","receive"] as const).map(side=><div key={side}>
        {side==="receive" && <div className="topic-name"><Icon name="publish"/>{group.name}</div>}
        <div className="topic-end">
          <small>{side==="send"?msg("Отправляют"):msg("Получают")}</small>
          {group[side].map(({method,topic},i)=><Button key={i} variant="link"
            onClick={()=>move({tab:"all",id:method.id,line:method.line?.toString()})}>
            <span>{topic.project}<small>{method.label}</small></span><Icon name="right" size={15}/>
          </Button>)}
        </div>
      </div>)}
    </div>)}
    {matches.length>2 && <Button variant="link" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
      {expanded?msg("Свернуть"):(msg("Все группы ·")+" ")+matches.length}</Button>}
  </div>;
}

const reviewLabels={
  unknown_service:msg("gRPC · не найдено имя сервиса"),
  grpc_registration:msg("gRPC · проверить регистрацию клиента"),
  unverified_rpc_address:msg("gRPC · проверить адрес сервера"),
  unknown_sender:msg("gRPC · неизвестен отправитель"),
  shared_sender:msg("gRPC · несколько отправителей"),
  grpc_handler:msg("gRPC · нет совпадений в коде сервера"),
  http_domain:msg("HTTP · домен в коде"),
  http_config:msg("HTTP · адрес из настроек"),
};
function reviewGroup(link:WorkspaceLink):keyof typeof reviewLabels | undefined {
  if (link.status!=="unresolved")return;
  if (link.protocol==="http" && !link.destination && !link.addressConflict) {
    if(link.configuration)return "http_config";
    if(/^[a-z0-9.-]+\.[a-z][a-z0-9-]*$/i.test(link.client))return "http_domain";
  }
  if(link.protocol!=="grpc")return;
  if(link.reason==="unknown_service" && link.review?.serviceImport)return "unknown_service";
  if(registrationIssue(link))return "grpc_registration";
  if(link.reason==="unverified_rpc_address" || link.reason==="unknown_sender" || link.reason==="shared_sender")return link.reason;
  if(link.review && !link.review.possibleEntries.length)return "grpc_handler";
}
function callStatus(link:WorkspaceLink) {
  const group=reviewGroup(link);
  if(group==="grpc_registration")return reviewLabels[group];
  return deploymentTitle(link) || (group ? reviewLabels[group] : link.automatic?msg("Найдено автоматически по коду"):statuses[link.status]);
}

export function CallList({workspace,page,move}:{workspace:WorkspaceSnapshot;page:Page;move:Move}) {
  const input=useRef<HTMLInputElement>(null);
  const scope=workspace.links.filter(l=>!page.project || involvesProject(l,page.project));
  const term=page.match?.trim().toLowerCase();
  const automatic=scope.filter(l=>l.automatic).length;
  const groups=new Map<keyof typeof reviewLabels,number>();
  for (const link of scope) {
    const group=reviewGroup(link);
    if(group)groups.set(group,(groups.get(group)??0)+1);
  }
  const matches=scope.filter(l=>(!page.status || (page.status==="automatic"?!!l.automatic:
    page.status===l.status || page.status===reviewGroup(l))) &&
    (page.review ? reviewKey(l)===page.review : !term || [serviceTitle(l),l.caller,l.operation,l.client,l.review?.serviceImport?.module,l.review?.serviceImport?.name,l.site.file,l.server?.file,l.channel?.group,l.review?.deployment?.project,l.configuration?.variable,l.grpcClients?.flatMap(c=>[c.file,...c.variables]).join(" ")]
      .some(label=>label?.toLowerCase().includes(term))));
  const max=Math.max(30,Number(page.at)||0);
  return <section className="call-list lib-content">
    <Button variant="link" onClick={()=>move({tab:"map",mode:"projects",project:page.project})}><Icon name="back"/>{msg("Карта проектов")}</Button>
    <h2>{msg("Связи сервисов")} · {page.project || msg("Все проекты")}</h2>
    <p>{workspace.environment} · {workspace.localRules?".atlas/links.json":workspace.discovered===undefined?"atlas.workspace.yaml":msg("Без локальных правил")}</p>
    {!!workspace.localRules?.ignored?.length && <details className="review-groups">
      <summary>{msg("Правила вне выбранных проектов")} · {workspace.localRules.skipped}</summary>
      {workspace.localRules.ignored.map(r=><p key={r.kind+r.number}>{r.kind} #{r.number} · {r.reason==="moved" ? msg("Путь проекта изменился") : msg("Проект отсутствует в выборке")}</p>)}
    </details>}
    <div className="call-filters">
      <SearchField input={input} label={msg("Поиск связи")} placeholder={msg("Метод, файл, клиент или переменная")} value={page.match??""}
        change={match=>move({...page,at:undefined,match,review:undefined},!!page.match)}/>
      <Select label={msg("Проект")} value={page.project??""} onChange={e=>move({...page,project:e.target.value,status:undefined,at:undefined,review:undefined})}>
        <option value="">{msg("Все проекты")}</option>
        {workspace.projects.map(p=><option key={p.id} value={p.id}>{p.directory??p.id}</option>)}
      </Select>
      <Select label={msg("Статус связи")} value={page.status??""} onChange={e=>move({...page,status:e.target.value,at:undefined,review:undefined})}>
        <option value="">{msg("Все статусы")}</option>
        {!!automatic && <option value="automatic">{msg("Найдено автоматически по коду")} · {automatic}</option>}
        {[...new Set(scope.map(l=>l.status))].map(s=><option key={s} value={s}>{statuses[s]} · {scope.filter(l=>l.status===s).length}</option>)}
        {!!groups.size && <optgroup label={msg("Что проверить")}>
          {[...groups].map(([group,count])=><option key={group} value={group}>{reviewLabels[group]} · {count}</option>)}
        </optgroup>}
      </Select>
    </div>
    {!term && (!page.status || page.status==="unresolved") && <ReviewGroups links={matches}
      select={(match,review)=>move({...page,at:undefined,status:"unresolved",match,review})}/>}
    {page.review && <Button variant="link" onClick={()=>move({...page,at:undefined,match:undefined,review:undefined})}>{msg("Сбросить группу")}</Button>}
    <p role="status">{msg("Найдено")} · {matches.length} {msg("из")} {scope.length}</p>
    {matches.slice(0,max).map(link=><Button className="lib-row" key={link.id} onClick={()=>move({
      tab:"map",mode:"links",pick:link.id,project:page.project??link.source})}>
      <span><strong>{serviceTitle(link)}</strong><small>{link.operation} · {callStatus(link)}</small><small>{callSite(link)}</small></span><Icon name="right"/>
    </Button>)}
    {max<matches.length && <Button variant="outline" onClick={()=>move({...page,at:String(max+30)},true)}>{msg("Ещё результаты")}</Button>}
    {!matches.length && <Button variant="link" onClick={()=>{move({tab:"map",mode:"calls"});input.current?.focus();}}>{msg("Сбросить фильтры")}</Button>}
  </section>;
}

export function ProjectLinks({links,move,project}:{links:WorkspaceLink[];move:Move;project?:string}) {
  const confirmed=links.filter(l=>l.status==="linked").length;
  const automatic=links.filter(l=>l.automatic).length;
  const external=links.filter(l=>l.status==="external").length;
  const unverified=links.length-confirmed-external;
  const domains=links.filter(l=>reviewGroup(l)==="http_domain");
  const byConfig=links.filter(l=>reviewGroup(l)==="http_config");
  const priority=(l:WorkspaceLink)=>l.addressConflict ? -1 : l.status==="linked" ? 0 : l.collection || l.addressPath ? 1 : l.configuration ? 2 : 3;
  const first=[...links].sort((a,b)=>priority(a)-priority(b));
  return <div className="project-links">
    <h3>{project?msg("Вызовы проекта"):msg("Между проектами")}</h3>
    {!links.length ? <p>{msg("В списке связей нет вызовов для этой выборки. Проверьте совпадения тем и настройки клиентов.")}</p> : <>
      <p>{[confirmed && (msg("С найденным обработчиком ·")+" ")+confirmed,external && (msg("Внешние ·")+" ")+external,
        unverified && (msg("Требуют проверки ·")+" ")+unverified].filter(Boolean).join(" / ")}</p>
      {!!automatic && <Button variant="link" onClick={()=>move({tab:"map",mode:"calls",project,status:"automatic"})}>
        {msg("Из них по коду без проверки адреса")} · {automatic}<Icon name="right"/></Button>}
      {!!domains.length && <p>{msg("Вызовы по домену ·")+" "}{domains.length}{msg(". Разных доменов ·")+" "}{new Set(domains.map(l=>l.client)).size}{msg(". Это могут быть внешние сервисы.")}</p>}
      {!!byConfig.length && <p>{msg("Адреса из настроек без получателя ·")+" "}{byConfig.length}{msg(". Откройте вызов, чтобы увидеть ключ и строку кода.")}</p>}
      {!domains.length && !byConfig.length && links.some(l=>l.reason==="missing_binding") && <p>{msg("Для части клиентов не указан проект-получатель.")}</p>}
    </>}
    {first.slice(0,5).map(l=><Button className="lib-row" key={l.id}
      onClick={()=>move({tab:"map",mode:"links",project:project ?? l.source,pick:l.id})}>
      <Icon name={l.status==="linked"?"path":"external"}/>
      <span>{serviceTitle(l)}<small>{l.operation} · {callStatus(l)}</small>
        {(l.applications || l.protocol==="http") && <small>{callSite(l)}</small>}</span><Icon name="right"/>
    </Button>)}
    {links.length>5 && <Button variant="link" onClick={()=>move({tab:"map",mode:"calls",project})}>{msg("Все вызовы ·")+" "}{links.length}</Button>}
  </div>;
}

export function ProjectMap({ws,index,catalog,page,move,choose}:{index:RequestIndex;ws:WorkspaceSnapshot;catalog:CatalogIndex;page:Page;
  move:Move;choose:(id:string,step:number)=>void}) {
  const projects=useMemo(()=>inventory(ws,catalog),[ws,catalog]);
  const filter=page.match ?? "";
  function setFilter(match:string) {
    move({tab:"map",mode:"projects",match},true);
  }
  const input=useRef<HTMLInputElement>(null);
  const board=useRef<HTMLDivElement>(null);
  const panel=useRef<HTMLElement>(null);
  const focus=useRef<HTMLElement>(null);
  const visible=projects.filter(p=>[p.id,p.directory].some(text=>text?.toLowerCase().includes(filter.trim().toLowerCase())));
  const selected=page.project ? projects.find(p=>p.id===page.project) : visible[0];
  const project=selected?.id;
  const links=project ? ws.links.filter(l=>involvesProject(l,project)) : [];
  const linked=ws.links.filter(l=>l.status==="linked").length;
  const showDetail=Boolean(page.project && selected && selected.id===page.project);
  const localFilter=filter.trim().length>0;
  function select(id?:string) {
    move({tab:"map",mode:"projects",project:id,match:page.match});
    if(panel.current)panel.current.scrollTop=0;
    if(board.current)board.current.scrollTop=0;
    requestAnimationFrame(()=>{
      if (focus.current?.parentElement) focus.current.parentElement.scrollTop=0;
      if(id)focus.current?.focus({preventScroll:true});
      else input.current?.focus();
    });
  }
  return <div className="project-map" ref={board} data-detail={showDetail}>
    <div className="project-board">
      <div className="project-heading">
        <div><h2>{msg("Карта проектов")+" "}<span>{visible.length}{filter && " / "+projects.length}</span></h2>
          <p>{msg("Выберите проект, чтобы увидеть его устройство и открыть код.")}</p></div>
        <SearchField input={input} label={msg("Найти проект")} placeholder={msg("Найти проект")} value={filter} change={setFilter}/>
      </div>
      {page.project && !selected && <div className="lib-empty" role="status">
        <span>{msg("Этого проекта нет в отчёте.")}</span><Button variant="link" onClick={()=>select()}>{msg("Сбросить выбор")}</Button>
      </div>}
      {!localFilter && !page.project && <div className="project-overview">
        <Icon name="path"/><span>{linked ? (msg("Связей с найденным обработчиком ·")+" ")+linked :
          msg("Между проектами пока нет подтверждённых связей.")}</span>
        {!!ws.links.length && <Button variant="link" onClick={()=>move({tab:"map",mode:"calls"})}>{msg("Разобрать вызовы ·")+" "}{ws.links.length}<Icon name="right"/></Button>}
      </div>}
      {!localFilter && !page.project && <div className="project-rules">{ws.environment} · {ws.localRules?".atlas/links.json":ws.discovered===undefined?"atlas.workspace.yaml":msg("Без локальных правил")}
        {!!ws.proposals?.length && <Button variant="link" onClick={()=>move({tab:"home",mode:"setup"})}>{msg("Проверить предложенные правила")} · {ws.proposals.length}</Button>}
      </div>}
      {showDetail && selected && <section className="project-focus" ref={focus} tabIndex={-1} aria-label={msg("Устройство проекта")}>
        <Button variant="link" className="project-back" onClick={()=>select()}><Icon name="back"/>{localFilter?msg("К результатам поиска"):msg("Все проекты")}</Button>
        <div className="project-context">
          <h3>{selected.directory??project}</h3>
          <Button variant="link" onClick={()=>select()}><Icon name="close"/>{msg("Снять выбор")}</Button>
        </div>
        {selected.available && <>
          <RequestPreview {...{index,project,page,move,choose}} hasEntries={selected.entries>0}/>
          {selected.entries===0 && <div className="project-other">
            <p>{msg("HTTP и GraphQL здесь не найдены. Начните с доступных разделов проекта.")}</p>
            {selected.stats.slice(0,3).map(({type,label,tab,count})=><Button variant="outline" key={type}
              onClick={()=>move({tab,project,type,mode:type==="file"?"files":undefined})}>
              {label} · {count.toLocaleString(locale)}<Icon name="right"/></Button>)}
          </div>}
          <MessageMatches catalog={catalog} links={ws.links} move={move} project={project}/>
        </>}
      </section>}
      {lanes.map(([title,icon],i)=>{
        const members=visible.filter(p=>p.lane===i);
        return members.length>0 && <section key={i} className="project-lane" data-lane={i}>
          <h3><Icon name={icon}/>{title}<small>{members.length}</small></h3>
          <div>{members.map(p=><Button variant="outline" key={p.id} className="project-tile"
            aria-pressed={selected===p} onClick={()=>select(p.id)}>
            <strong>{p.directory??p.id}</strong><Icon name="right" size={16}/>
            <small>{p.stats.slice(0,2).map(s=>s.label+" "+s.count.toLocaleString(locale)).join(" · ") ||
              (p.available?msg("Нет распознанных объектов"):msg("Нет доступа к проекту"))}</small>
          </Button>)}</div>
        </section>;
      })}
      {!localFilter && !page.project && <MessageMatches catalog={catalog} links={ws.links} move={move}/>}
      {!visible.length && <div className="lib-empty">{msg("Проект не найден.")+" "}<Button variant="link" onClick={()=>setFilter("")}>{msg("Сбросить поиск")}</Button></div>}
    </div>
    <aside tabIndex={-1} ref={panel} aria-label={msg("Состав проекта")}>
      {selected && <>
        <small>{showDetail?msg("Выбранный проект"):msg("Первый проект в списке")}</small>
        <h2>{selected.directory??project}</h2>
        {!selected.available ? <p>{msg("Проверьте доступ к папке проекта и повторите сканирование.")}</p> : <>
          {!showDetail && <RequestPreview {...{index,project,page,move,choose}} hasEntries={selected.entries>0}/>}
          {!showDetail && selected.entries===0 && <p>{msg("HTTP и GraphQL здесь не найдены. Выберите раздел ниже, чтобы посмотреть код проекта.")}</p>}
          {selected.stats.map(({type,label,tab,count})=><Button className="lib-row" key={type}
            onClick={()=>move({tab,project,type})}><span>{label}</span><b>{count.toLocaleString(locale)}</b><Icon name="right"/></Button>)}
          <Button variant="link" onClick={()=>move({tab:"code",mode:"files",project})}><Icon name="folder"/>{msg("Дерево файлов")}</Button>
        </>}
        {links.length>0 && <Button variant="link" onClick={()=>move({tab:"map",mode:"links",project})}>
          <Icon name="map"/>{msg("Связи проекта ·")+" "}{links.length}</Button>}
        <ProjectLinks links={links} move={move} project={project}/>
      </>}
    </aside>
  </div>;
}
