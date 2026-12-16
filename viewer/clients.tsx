import { useMemo, useRef, useState } from "react";
import { clientComponents, clientDeclarations, type ClientRequest, clientPaths, clientMatches, clientCallers, type ClientIndex, type ClientUnit } from "../src/core/client";
import type { RequestIndex } from "../src/core/request-flow";
import type { Choose, Page, Move } from "./catalog";
import { msg } from "./i18n";
import { cleanSearch } from "./find";
import { searchTerms } from "./search-help";
import { Icon } from "./icon";
import { Button, SearchField, useCompactSearch } from "./ui";
import "./clients.css";

const key=(u:ClientUnit)=>u.file+"#"+u.name;
const normalize=(s:string)=>s.toLowerCase().replaceAll("ё","е").replace(/[\s_-]+/g,"");
const kind=(unit:ClientUnit)=>unit.component ? msg("Компонент React") : msg("Функция");
const reasons={
  operation:msg("Совпадает операция"),path:msg("Совпадает путь"),suffix:msg("Совпадает конец адреса"),
  parameter:msg("Совпадает шаблон адреса"),
};

const statuses={
  single:msg("Один вариант"), ranked:msg("Есть более точное совпадение"), multiple:msg("Равные варианты"),
  bridge:msg("Через адаптер GraphQL"), contract:msg("Только описание API"), missing:msg("Нет совпадения"),
};
function resolveRequest(index:RequestIndex,request:ClientRequest,declarations=clientDeclarations(request,index.apiDeclarations)) {
  const candidates=clientMatches(request,index.routes,declarations);
  const adapted=(request.bridges??[]).map(bridge=>({bridge,routes:index.routes.filter(r=>r.type==="graphql_operation" && r.label===bridge.label)}));
  const status=adapted.some(a=>a.routes.length)?"bridge":candidates.length>1 ? (candidates[1].rank===candidates[0].rank?"multiple":"ranked") :
    candidates.length?"single":declarations.length?"contract":"missing";
  return {candidates,declarations,status,adapted} as const;
}

function RequestTargets({index,request,choose}:{index:RequestIndex;request:ClientRequest;choose:Choose}) {
  const {candidates,declarations,adapted}=resolveRequest(index,request);
  const best=candidates.filter(c=>c.rank===candidates[0].rank);
  const weaker=candidates.slice(best.length);
  const render=({route,match,documented}:typeof candidates[number])=>{
    const item=index.routes.find(r=>r.id===route.id);
    return <Button key={route.id} className="client-destination" onClick={()=>choose(route.id,0)}>
      <Icon name="server"/><span>{route.label}
        <small>{[route.project,item?.app?.name && item.app.name!==route.project && !item.app.name.startsWith(route.project+" / ")?item.app.name:undefined,item?.handlers.map(h=>h.label).join(", "),documented?msg("Префикс и путь есть в OpenAPI"):reasons[match]].filter(Boolean).join(" · ")}</small></span>
      <Icon name="right"/></Button>;
  };
  return <>
    {!!adapted.length && <div className="client-bridge">
      <strong>{msg("Через адаптер GraphQL")}</strong>
      <p>{msg("Клиент может заменить HTTP-запрос операцией GraphQL. Проверьте настройки адаптера и флаги приложения.")}</p>
      {adapted.map(({bridge:b,routes},i)=><div key={i}>
        <ol>
          <li>{msg("Подключение адаптера")}<small>{b.provider.file} · L{b.provider.line}</small></li>
          <li>{msg("Сопоставление пути")}<small>{b.mapping.file} · L{b.mapping.line}</small></li>
          <li>{b.adapter.name}<small>{b.adapter.file} · L{b.adapter.line}</small></li>
          {b.helper && <li>{b.helper.name}<small>{b.helper.file} · L{b.helper.line}</small></li>}
          <li><strong>{b.label}</strong><small>{b.document.file} · L{b.document.line}</small></li>
        </ol>
        {routes.length>1 && <p>{msg("Подходят несколько обработчиков GraphQL. Проверьте, какой сервер выбран клиентом.")}</p>}
        {routes.map(route=>render({route,match:"operation",rank:0}))}
        {!routes.length && <p>{msg("Серверное поле GraphQL не найдено. Проверьте документ операции и проект с резолвером.")}</p>}
      </div>)}
    </div>}
    {!!adapted.length && <div className="client-caption">{msg("Если запрос отправлен по HTTP")}</div>}
    {!!declarations.length && <details className="client-contract" open={!adapted.length && !best.length && declarations.length<=3}>
      <summary>{msg("Где описан запрос")} · {declarations.length}</summary>
      {declarations.map((d,i)=><div key={i}>
        <strong>{d.kind==="graphql"?msg("Схема GraphQL"):d.kind==="typescript"?msg("Типы TypeScript"):msg("Описание OpenAPI")}</strong> · {d.label}
        <small>{[d.project,d.file,d.line?"L"+d.line:undefined].filter(Boolean).join(" · ")}</small>
        {!!d.bases?.length && <small>{msg("Префикс в описании")} · {d.bases.map(b=>b||"/").join(", ")}</small>}
      </div>)}
    </details>}
    {best.length ? <>
      <div className="client-caption">{msg("Возможные обработчики")} · {candidates.length}</div>
      {candidates.length>1 && <p>{best.length>1 ? msg("Несколько маршрутов подходят одинаково. Сверьте проект, базовый адрес клиента и версию API.") :
        msg("Сначала показан более точный путь. Проверьте адрес сервера и порядок регистрации маршрутов.")}</p>}
      {best.map(render)}
      {!!weaker.length && <details><summary>{msg("Менее точные совпадения")} · {weaker.length}</summary>{weaker.map(render)}</details>}
    </> : <p className="client-missing">{adapted.length ? msg("Для прямого HTTP-запроса обработчик не найден.") : declarations.length ?
      msg("В описании API есть этот запрос. Реализация в снимке не найдена. Проверьте, включён ли проект сервера и совпадает ли версия схемы.") :
      request.source==="http" ? msg("Обработчик не найден. Проверьте проект сервера, префикс маршрута и версию API.") :
      msg("Серверное поле GraphQL не найдено. Проверьте документ операции и проект с резолвером.")}</p>}
  </>;
}

function origin(client:ClientIndex,unit:ClientUnit) {
  return [client.project,unit.scope].filter(Boolean).join(" / ") || msg("Корень проекта");
}
function condition(request:ClientRequest) {
  const b=request.branch;
  return b && [msg("Условие"),b.flag,b.truthy?msg("выполнено"):msg("не выполнено"),"L"+b.line].join(" · ");
}
function Buckets({label,values,current,select}:{label:string;values:string[];current?:string;select:(value?:string)=>void}) {
  const counts=new Map<string,number>();
  for(const key of values)counts.set(key,(counts.get(key)??0)+1);
  if(current && !counts.has(current))counts.set(current,0);
  const items=[...counts].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0]));
  return <div className="client-buckets" role="group" aria-label={label}>
    <strong>{label}</strong>
    <div><Button variant="outline" aria-pressed={!current} onClick={()=>select()}>{msg("Все")} · {values.length}</Button>
      {items.map(([name,count])=><Button variant="outline" key={name} aria-pressed={name===current} onClick={()=>select(name)}>
        {name} · {count}</Button>)}
    </div>
  </div>;
}
function RequestList({index,page,move}:{index:RequestIndex;page:Page;move:Move}) {
  const [limit,show]=useState(20);
  const compact=useCompactSearch();
  const sites=useMemo(()=>{
    const cache=new Map<string,ReturnType<typeof resolveRequest>>();
    const schemas=new Map<string,NonNullable<RequestIndex["apiDeclarations"]>>();
    for(const d of index.apiDeclarations??[]) {
      const key=d.kind==="graphql"?d.label:d.label.split(" ")[0];
      const list=schemas.get(key)??[];
      list.push(d);
      schemas.set(key,list);
    }
    return (index.clients??[]).filter(c=>!page.project || c.project===page.project).flatMap(client=>client.units.flatMap(unit=>unit.requests.map(request=>{
      const id=JSON.stringify([request.source,request.label,request.bridges]);
      const bucket=request.source==="http"?request.label.split(" ")[0]:request.label;
      const result=cache.get(id)??resolveRequest(index,request,clientDeclarations(request,schemas.get(bucket)));
      cache.set(id,result);
      const {candidates}=result;
      const best=candidates.filter(c=>c.rank===candidates[0].rank);
      const servers=new Set([...best.map(c=>c.route.project??index.project),...result.adapted.flatMap(a=>a.routes.map(r=>r.project??index.project))]);
      const server=servers.size>1?msg("Несколько проектов"):[...servers][0]??msg("Обработчик не найден");
      return {client,unit,request,server,scope:origin(client,unit),...result};
    })));
  },[index,page.project]);
  const query=page.query??"";
  const terms=[query,...searchTerms(query)].map(normalize);
  const searched=sites.filter(({request,unit,client,candidates,declarations,adapted})=>{
    if(!query)return true;
    const haystack=normalize([request.label,request.via,request.receiver,request.branch?.flag,request.factory?.name,unit.name,unit.file,client.project,...unit.terms,
      ...candidates.map(c=>c.route.project),...declarations.map(d=>d.project),...adapted.flatMap(a=>a.routes.map(r=>r.project)),
      ...(request.bridges??[]).flatMap(b=>[b.label,b.adapter.name,b.helper?.name,b.document.file])].join(" "));
    return terms.some(t=>!!t && haystack.includes(t));
  });
  const scoped=searched.filter(s=>!page.sender || page.sender===s.scope);
  const found=scoped.filter(s=>!page.receiver || page.receiver===s.server);
  const selected=Object.hasOwn(statuses,page.entryType??"")?page.entryType as keyof typeof statuses:undefined;
  const rows=found.filter(row=>!selected || row.status===selected);
  return <>
    <details className="client-refine" open={!compact || !query}>
      <summary>{msg("Фильтры")} · {msg("Места запросов")} · {rows.length}
        {(page.sender || page.receiver || selected) && <small>{[page.sender,page.receiver,selected && statuses[selected]].filter(Boolean).join(" · ")}</small>}
      </summary>
    <div className="client-map">
      <Buckets label={msg("Откуда отправляют запросы")} values={searched.map(s=>s.scope)} current={page.sender}
        select={sender=>{show(20);move({...page,sender,receiver:undefined,entryType:undefined});}}/>
      <Buckets label={msg("Где найден подходящий обработчик")} values={scoped.map(s=>s.server)} current={page.receiver}
        select={receiver=>{show(20);move({...page,receiver,entryType:undefined});}}/>
      <small>{msg("Числа показывают места вызова в коде. Источник определён по папке пакета. Для каждого вызова учтены лучшие совпадения.")}</small>
    </div>
    <div className="client-filters">
      {[undefined,...Object.keys(statuses) as (keyof typeof statuses)[]].map(k=><Button variant="outline" aria-pressed={selected===k} key={k??"all"}
        onClick={()=>{show(20);move({...page,entryType:k},true);}}>
        {k?statuses[k]:msg("Все")} · {k?found.filter(row=>row.status===k).length:found.length}
      </Button>)}
    </div>
    </details>
    {!rows.length && <p role="status">{msg("Нет совпадений")}</p>}
    {rows.slice(0,limit).map(({client,request,unit,status,candidates,declarations,adapted},i)=>{
      const projects=[...new Set([...candidates.map(c=>c.route.project),...adapted.flatMap(a=>a.routes.map(r=>r.project))])].filter(Boolean);
      if(!projects.length && !candidates.length)projects.push(...new Set(declarations.map(d=>d.project).filter(Boolean)));
      return <Button key={i} className="client-site client-unit" onClick={()=>move({...callerPage(client,unit,request.label),
        query,sender:page.sender,receiver:page.receiver,from:page.project,section:"requests",entryType:page.entryType,at:String(request.line)})}>
        <Icon name="call"/><span><strong>{request.label}</strong><small>{[client.project,unit.name,request.factory?.name,unit.file,"L"+request.line].filter(Boolean).join(" · ")}</small>
          {request.branch && <small>{condition(request)}</small>}
          {!!adapted.length && <small>{adapted.map(a=>a.bridge.label).join(" · ")}</small>}
          <small className="client-reason">{[statuses[status],...projects].join(" · ")}</small></span><Icon name="right"/></Button>;
    })}
    {rows.length>limit && <Button variant="outline" onClick={()=>show(limit+20)}>{msg("Ещё результаты")}</Button>}
  </>;
}

function lookup(index:RequestIndex,query:string,project?:string) {
  const values=[query,...searchTerms(query)].map(normalize).filter(Boolean);
  return (index.clients??[]).filter(c=>!project || c.project===project).flatMap(client=>client.units.flatMap((unit,id)=>{
    const fields=[unit.name,...unit.terms,...unit.requests.flatMap(r=>[r.label,r.factory?.name??r.via,...r.bridges?.map(b=>b.label)??[]])].map(normalize);
    let score=0;
    for(const word of values) {
      const match=fields[0]===word ? 15 : fields.includes(word)?12:fields.some(s=>s.includes(word))?8:
        normalize(unit.file).includes(word)?2:0;
      if(match)score=Math.max(score,match+(word===values[0]?2:0));
    }
    if(!score && values.length)return [];
    const reason=unit.terms.filter(t=>values.some(v=>normalize(t).includes(v))).sort((a,b)=>Number(b.includes("."))-Number(a.includes(".")))[0];
    return [{unit,id,client,reason,score:score+(unit.component?2:0)+(/(?:Page|Screen)$/.test(unit.name)?1:0)}];
  })).sort((a,b)=>b.score-a.score || a.unit.name.localeCompare(b.unit.name));
}
export function SearchClients({index,page,move}:{index:RequestIndex;page:Page;move:Move}) {
  const results=lookup(index,page.query??"",page.project);
  if(!results.length)return null;
  return <Button className="client-search" variant="outline" onClick={()=>move({tab:"home",mode:"clients",project:page.project,query:page.query},false,
    {back:"К результатам поиска",title:page.query!})}>
    <Icon name="grid"/><span>{msg("Где это встречается в интерфейсе")} · {results.length}
      <small>{results.slice(0,3).map(r=>r.unit.name).join(" · ")}</small></span><Icon name="right"/>
  </Button>;
}
function callerPage(client:ClientIndex,unit:ClientUnit,query:string):Page {
  return {tab:"home",mode:"clients",project:client.project,pick:key(unit),entryQuery:query};
}
function Components({client,unit,query,move}:{client:ClientIndex;unit:ClientUnit;query:string;move:Move}) {
  const components=clientComponents(client,unit);
  if(unit.component || !components.length)return null;
  return <details className="client-components">
    <summary>{msg("Какие компоненты вызывают эту функцию")} · {components.length}</summary>
    {components.map(c=><Button variant="link" key={key(c)}
      onClick={()=>move(callerPage(client,c,query))}>{origin(client,c)} · {c.name}<small>{c.file}</small></Button>)}
  </details>;
}
function ClientContract({request}:{request:ClientRequest}){
  const c=request.contract;
  if(!c)return null;
  return <small>ts-rest · {c.package} · {c.version}
    {c.linked && <> · {msg("Локальная ссылка")} · {msg("Запрошено")} {c.requested}</>}
    {c.linked && c.requested!==c.version && <strong> · {msg("Версии различаются")}</strong>}
    {c.wrapped && <> · {msg("Через обёртку клиента")}</>}
  </small>;
}

export function ClientCallers({index,entries,move,showOrigins}:{index:RequestIndex;entries:Set<string>;move:Move;showOrigins?:boolean}) {
  const callers=useMemo(()=>clientCallers(index.clients,index.routes.filter(r=>entries.has(r.id)),index),[index,entries]);
  const [limit,show]=useState(12);
  const [scope,setScope]=useState<string>();
  const [weak,setWeak]=useState(false);
  if(!callers.length)return null;
  const names=callers.map(c=>origin(c.client,c.unit));
  const origins=new Set<string>();
  if(showOrigins)for(const {client,unit,stronger} of callers){
    if(stronger)continue;
    const components=clientComponents(client,unit);
    for(const caller of components.length?components:[unit])origins.add(origin(client,caller));
  }
  const current=scope && names.includes(scope)?scope:undefined;
  const scoped=callers.filter((_,i)=>!current || current===names[i]);
  const alternatives=scoped.filter(c=>c.stronger);
  const primary=scoped.filter(c=>!c.stronger);
  const showWeak=!!alternatives.length && (weak || !primary.length);
  const rows=showWeak ? alternatives : primary;
  return <details className="client-callers">
    <summary>{msg("Возможные вызовы из интерфейса")}{!showOrigins && " · "+callers.length}
      {showOrigins && <small>{origins.size?[...origins].join(", "):msg("Только менее точные совпадения")}</small>}
    </summary>
    <p>{msg("Сопоставление по коду. Адрес сервера и выполнение запроса нужно проверить отдельно.")}</p>
    <Buckets label={msg("Откуда отправляют запросы")} values={names} current={current} select={s=>{setScope(s);setWeak(false);show(12);}}/>
    {!!alternatives.length && !!primary.length && <div className="client-filters">
      <Button variant="outline" aria-pressed={!showWeak} onClick={()=>{setWeak(false);show(12);}}>{msg("Лучшие совпадения")} · {primary.length}</Button>
      <Button variant="outline" aria-pressed={showWeak} onClick={()=>{setWeak(true);show(12);}}>{msg("Менее точные")} · {alternatives.length}</Button>
    </div>}
    {showWeak && <p>{msg("У этих вызовов есть более точное совпадение в другом маршруте. Откройте вызов и сравните адреса.")}</p>}
    {rows.slice(0,limit).map(({client,request,unit,match,route,bridge,stronger,ties},i)=><div key={[client.project,unit.file,unit.name,request.line,request.label,route.id,bridge?.label,i].join("|")}>
    <Button className="summary-step" onClick={()=>move({...callerPage(client,unit,request.label),at:String(request.line)})}>
      <Icon name="grid"/><span>{unit.name} · {request.label}
        <ClientContract request={request}/>
        {request.branch && <small>{condition(request)}</small>}
        <small>{bridge?msg("Через адаптер GraphQL"):reasons[match]} · {route.label}</small>
        {stronger && <small className="client-alternative">{msg("Точнее подходит")} · {stronger.map(r=>[r.project,r.label].filter(Boolean).join(" · ")).join(", ")}</small>}
        {ties && <small className="client-alternative">{statuses.multiple} · {ties}</small>}
        <small>{[client.project,unit.file,"L"+request.line].filter(Boolean).join(" · ")}</small>
      </span><Icon name="right"/>
    </Button><Components {...{client,unit,move}} query={request.label}/></div>)}
    {rows.length>limit && <Button variant="link" onClick={()=>show(limit+12)}>{msg("Ещё результаты")}</Button>}
  </details>;
}
export function Clients({index,page,move,choose}:{index:RequestIndex;page:Page;move:Move;choose:Choose}) {
  const input=useRef<HTMLInputElement>(null);
  const [limit,show]=useState(20);
  const query=page.query??"";
  const requests=page.section==="requests";
  const results=useMemo(()=>requests?[]:lookup(index,query,page.project),[index,query,page.project,requests]);
  const client=index.clients?.find(c=>c.project===page.project);
  const id=client?.units.findIndex(u=>key(u)===page.pick)??-1;
  const unit=client?.units[id];
  const paths=useMemo(()=>client && unit?clientPaths(client,id):[],[client,unit,id]);
  const phrase=unit?.terms.find(t=>normalize(t)===normalize(query) && t!==unit.name);
  const filter=page.entryQuery??"";
  const operations=[...new Set(paths.map(p=>p.request.label))].sort();
  const exact=paths.filter(({request})=>normalize(request.label)===normalize(filter));
  const tokens=[filter,...searchTerms(filter)].map(normalize);
  const selected=page.at && exact.filter(p=>p.steps.length===1 && p.request.line===Number(page.at));
  const matches=selected && selected.length ? selected : exact.length?exact:paths.filter(({request})=>tokens.some(token=>[request.label,request.via,request.factory?.name??"",...request.bridges?.map(b=>b.label)??[]].some(t=>normalize(t).includes(token))));
  const setFilter=(value:string)=>{show(20);move({...page,at:undefined,entryQuery:cleanSearch(value)},true);};
  const parents=client?.units.filter(u=>u.calls.some(c=>c.to===id))??[];
  const previous=()=>move({tab:"home",mode:"clients",query,section:page.section,sender:page.sender,receiver:page.receiver,entryType:page.entryType,project:page.from || undefined});
  const select=(c:ClientIndex,u:ClientUnit)=>move({...callerPage(c,u,""),query,section:page.section,sender:page.sender,receiver:page.receiver,entryType:page.entryType,from:page.pick?page.from:page.project});
  return <div className="lib-body"><div className="lib-content client-content" key={page.pick}>
    <section className="client-view">
      <Button variant="link" onClick={()=>page.pick?previous():move({tab:"home",project:page.project})}>
        <Icon name="left"/>{page.pick?(requests?msg("К списку запросов"):msg("К списку экранов")):msg("Обзор")}</Button>
      <h1>{phrase??unit?.name??msg("От экрана до данных")}</h1>
      {client && unit ? <>
        <p>{[client.project,phrase?unit.name:undefined,unit.file,"L"+unit.line].filter(Boolean).join(" · ")}</p>
        {!!unit.terms.some(t=>t.includes(".")) && <div className="client-terms">{unit.terms.filter(t=>t.includes(".")).map(t=><span key={t}>{t}</span>)}</div>}
        <Components {...{client,unit,move}} query={filter}/>
        {!!parents.length && <details><summary>{msg("Где используется")} · {parents.length}</summary>
          {parents.map(parent=><Button variant="link" key={key(parent)} onClick={()=>select(client,parent)}>{parent.name} · {parent.file}</Button>)}
        </details>}
        {paths.length>1 && <p>{msg("Для каждого места запроса показан один короткий путь. Выберите серверный вход, чтобы проверить обработчик и работу с данными.")}</p>}
        <SearchField label={msg("Фильтр запросов")} placeholder={msg("Адрес, операция или функция")} value={filter} input={input} change={setFilter}/>
        <details className="client-operations"><summary>{msg("Какие запросы здесь есть")} · {operations.length}</summary>
          <div>{operations.map(label=><Button variant="outline" aria-pressed={filter===label} key={label} onClick={e=>{
            e.currentTarget.closest("details")!.open=false;setFilter(label);input.current?.focus();
          }}>{label}</Button>)}</div>
        </details>
        {!matches.length && <p role="status">{msg("Нет совпадений")}</p>}
        <div className="client-count" role="status">{msg("Места запросов")} · {matches.length} {msg("из")} {paths.length}</div>
        {matches.slice(0,limit).map(({request,steps},i)=>{
          return <article className="client-path" key={i}>
            <h2>{request.label}</h2>
            <ol>{steps.map(({unit:u,line},j)=><li key={j}><strong>{u.name}</strong><small>{u.file} · L{line}</small>
              {j>0 && u.terms.some(t=>t.includes(".")) && <div className="client-terms">{u.terms.filter(t=>t.includes(".")).map(t=><span key={t}>{t}</span>)}</div>}
            </li>)}
              {request.branch && <li><strong>{condition(request)}</strong></li>}
              {request.factory && <li><strong>{request.factory.name}</strong><small>{msg("Создание клиента")} · L{request.factory.line}</small></li>}
              {request.contract && <li><ClientContract request={request}/>
                <small>{request.contract.file} · L{request.contract.line}</small></li>}
              <li><strong>{request.document?msg("Документ GraphQL"):[request.receiver,request.via].filter(Boolean).join(".")}</strong>
                <small>{request.document ? request.document.file+" · L"+request.document.line :
                  request.source==="hook" ? msg("По имени хука, документ не установлен") : msg("HTTP из клиентского кода")}</small>
              </li>
            </ol>
            <RequestTargets {...{index,request,choose}}/>
          </article>;
        })}
      </> : <>
        {page.pick && <p role="status">{msg("Этого объекта нет в текущем снимке.")}</p>}
        <div className="client-filters">
          <Button variant="outline" aria-pressed={!requests} onClick={()=>{show(20);move({...page,pick:undefined,section:undefined,sender:undefined,receiver:undefined,entryType:undefined});}}>{msg("Экраны и функции")}</Button>
          <Button variant="outline" aria-pressed={requests} onClick={()=>{show(20);move({...page,pick:undefined,section:"requests"});}}>{msg("Запросы клиента")}</Button>
        </div>
        {!requests && <p>{msg("Найдите компонент или функцию. Atlas покажет запросы, которые они могут отправлять, и возможные обработчики в выбранных проектах.")}</p>}
        <SearchField label={msg("Поиск по интерфейсу")} placeholder={requests?msg("Запрос, проект или файл"):msg("Компонент, текст, операция или файл")} value={query} input={input}
          change={query=>{show(20);move({...page,query:cleanSearch(query),pick:undefined},true);}}/>
        {requests ? <RequestList {...{index,page,move}}/> : <>
        <div className="client-count" role="status">{msg("Компоненты и функции с запросами")} · {results.length}</div>
        {!results.length && <p role="status">{msg("Нет совпадений")}</p>}
        {results.slice(0,limit).map(({client,unit,reason})=><Button key={client.project+key(unit)} className="client-unit" onClick={()=>{show(20);select(client,unit);}}>
          <Icon name={unit.component?"grid":"call"}/><span><strong>{unit.name}</strong>{reason && <small className="client-reason">{msg("Где найдено совпадение")} · {reason}</small>}
            <small>{[client.project,kind(unit),unit.file].filter(Boolean).join(" · ")}</small></span><Icon name="right"/></Button>)}
        </>}
      </>}
      {(unit?matches:results).length>limit && <Button variant="outline" onClick={()=>show(limit+20)}>{msg("Ещё результаты")}</Button>}
    </section>
  </div></div>;
}
