import { msg } from "./i18n";
import { useMemo, useRef, useState } from "react";
import type { RequestIndex } from "../src/core/request-flow";
import { effectLabel } from "./effect-label";
import { tableBranches, tableRequests } from "../src/core/table-requests";
import type { Choose, Page } from "./catalog";
import { tableBatch } from "./history";
import { Icon } from "./icon";
import { batchSize } from "./request-settings";
import { Button, SearchField, Segments } from "./ui";

type Props = {
  index: RequestIndex; table: string; choose: Choose;
  page?: Page; move?: (next: Page, replace: boolean) => void;
};

const kinds = ["read","write"] as const;
type Kind = typeof kinds[number];
const perPage = 8;

export function TableRequests({index,table,choose,page,move}:Props) {
  const [batch,setBatch]=useState(()=>page ? tableBatch() ?? batchSize : batchSize);
  const {hits,truncated,ambiguous}=useMemo(()=>tableRequests(index,table,batch),[index,table,batch]);
  const branches=useMemo(()=>tableBranches(index,table),[index,table]);
  const [local,setLocal]=useState<Pick<Page,"access"|"match"|"at"|"sample">>({});
  const input=useRef<HTMLInputElement>(null);
  const byKind=useMemo(()=>({read:hits.filter(h=>h.kind==="read"),write:hits.filter(h=>h.kind==="write")}),[hits]);
  const state=page ?? local;
  const active=kinds.find(k=>k===state.access) ?? (page ? (byKind.read.length ? "read" : "write") : undefined);
  const update=(access?:Kind,match?:string,at?:number,sample?:string)=>{
    const next={access, match, at:at?.toString(),sample};
    if (page && move) move({...page,...next},true);
    else setLocal(next);
  };
  const term=state.match?.trim().toLowerCase();
  const rows=active ? byKind[active] : [];
  const matching=term ? rows.filter(h=>[h.route.label,h.route.app?.name,h.route.project,h.operation,h.file]
    .some(s=>s?.toLowerCase().includes(term))) : rows;
  const groups=new Map<string,typeof hits>();
  for (const hit of matching) {
    const items=groups.get(hit.route.id) ?? [];
    items.push(hit);
    groups.set(hit.route.id,items);
  }
  const found=[...groups.values()];
  const shown=Math.max(perPage,Number(state.at)||0);
  return <section className={"table-requests"+(page?"":" impact")} data-batch={batch}>
    <h3>{page ? msg("Запросы к таблице") : msg("Другие пути к данным")}</h3>
    {hits.length>0 ? <>
      <small>{msg("Каждый запрос учтён один раз для каждого вида доступа. Выберите запрос, чтобы открыть строку. Значок ≈ отмечает вывод по коду ORM.")}</small>
      <Segments label={msg("Доступ к данным")}>{kinds.map(kind=><Button key={kind}
        aria-pressed={active===kind} onClick={()=>update(!page && kind===active ? undefined : kind)}>
        {kind==="read"?msg("Чтение"):msg("Запись")} · {new Set(byKind[kind].map(h=>h.route.id)).size}
      </Button>)}</Segments>
      {(rows.length>perPage || state.match) && <SearchField input={input} label={msg("Поиск по обращениям к таблице")}
        placeholder={msg("Маршрут, метод или файл")} value={state.match ?? ""} change={text=>update(active,text)}/>}
      {active && !rows.length && <p>{msg("В этих запросах нет")+" "}{active==="read"?msg("чтения"):msg("записи")}.</p>}
      {!!rows.length && !found.length && <p role="status">{msg("Нет совпадений. Проверьте название или очистите поиск.")}</p>}
      {found.length>0 && <div className="access-results">
        {found.slice(0,shown).map(group=>{
          const {route}=group[0];
          const expanded=state.sample===route.id;
          const app=route.app?.name;
          const source=app && (app===route.project || app.startsWith(route.project+" / ")) ? app :
            [route.project,app].filter(Boolean).join(" · ");
          return <div key={route.id}>
            {(expanded ? group : group.slice(0,1)).map((h,i)=><Button key={h.step} onClick={()=>choose(route.id,h.step)}>
              <span>{i===0 && <b>{route.label}</b>}
                <small>{[i===0 && source,(msg("Шаг")+" ")+(h.step+1)].filter(Boolean).join(" · ")}</small>
                <small>{h.inferred && "≈ "}{h.operation} · L{h.line}</small>
                <small>{h.file}</small>
              </span><Icon name="right" size={16}/>
            </Button>)}
            {group.length>1 && <Button variant="link" aria-expanded={expanded}
              onClick={()=>update(active,state.match,shown,expanded ? undefined : route.id)}>
              {expanded ? msg("Свернуть шаги") : (msg("Ещё шаги ·")+" ")+(group.length-1)}
            </Button>}
          </div>;
        })}
      </div>}
      {found.length>shown && <Button variant="link" onClick={()=>update(active,state.match,shown+perPage,state.sample)}>{msg("Ещё запросы ·")+" "}{shown}{" "+msg("из")+" "}{found.length}</Button>}
    </> : <p>{msg("В основных путях запросов нет перехода к этой таблице.")}</p>}
    {!!branches.length && <BranchAccess {...{index,branches,choose,page,move}}/>}
    {ambiguous>0 && <p>{msg("У части запросов несколько возможных обработчиков. Такие запросы пропущены ·")+" "}{ambiguous}</p>}
    {truncated>0 && <div className="db-hint">{msg("Длинных цепочек с неполным разбором ·")+" "}{truncated}
      <Button variant="link" onClick={()=>setBatch(batch+batchSize)}>{msg("Проверить ещё")+" "}{batchSize}{" "+msg("шагов")}</Button></div>}
  </section>;
}

function BranchAccess({index,branches,choose,page,move}:Pick<Props,"index"|"choose"|"page"|"move"> & {branches:ReturnType<typeof tableBranches>}) {
  const [filter,change]=useState("");
  const [limit,show]=useState(perPage);
  const input=useRef<HTMLInputElement>(null);
  const query=page?.resource ?? filter;
  const results=query ? branches.filter(({route,label,hit})=>[route.label,label,hit.action.operation,hit.action.site.file]
    .some(s=>s?.toLowerCase().includes(query.trim().toLowerCase()))) : branches;
  return <details className="branch-access">
    <summary>{msg("Отдельные ветви и фоновые задачи")} · {branches.length}</summary>
    <p>{msg("Примеры путей к строкам кода. Эти обращения не входят в число прямых запросов.")}</p>
    {branches.length>perPage && <SearchField label={msg("Поиск по ветвям")} placeholder={msg("Маршрут, метод или файл")}
      value={query} input={input} change={resource=>{
        if(page && move) move({...page,resource},true);
        else change(resource);
        show(perPage);
      }}/>}
    {!results.length && <p>{msg("Нет совпадений. Проверьте название или очистите поиск.")}</p>}
    <div className="access-results">{results.slice(0,limit).map(({route,handler,label,hit},i)=>
      <div key={i}><Button onClick={()=>choose(route.id,hit.via.length+1,undefined,handler,hit.via)}>
        <span><b>{route.label}</b><small>{label} · {hit.action.kind==="write"?msg("Запись"):msg("Чтение")}</small>
          <small>{effectLabel(index,{target:handler,label},hit).ownerPath}</small>
          <small>{[hit.branch==="callback" && msg("Внутри callback"),hit.branch==="catch" && msg("При ошибке"),
            hit.conditional && msg("По условию"),hit.action.operation,"L"+hit.action.site.startLine].filter(Boolean).join(" · ")}</small>
          <small>{hit.action.site.file}</small></span><Icon name="right" size={16}/>
      </Button></div>)}</div>
    {results.length>limit && <Button variant="link" onClick={()=>show(limit+perPage)}>{msg("Ещё")} {Math.min(perPage,results.length-limit)}</Button>}
  </details>;
}
