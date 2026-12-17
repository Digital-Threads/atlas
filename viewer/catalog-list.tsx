import { msg, locale } from "./i18n";
import { useMemo, useRef, useState } from "react";
import type { Item } from "../src/core/impact";
import { countByType, inScope, isOperation } from "../src/core/inventory";
import { cleanSearch, findItems } from "./find";
import type { Page } from "./catalog";
import { resultLimit } from "./history";
import { Icon } from "./icon";
import { declaredModule, kinds, severity } from "./labels";
import { Button, Dialog, SearchField, Select } from "./ui";

type Saved = {pins:string[]; recent:string[]};
type Visit = (item:Item)=>void;
type Props = {
  items: Item[]; page:Page; move:(page:Page,replace?:boolean)=>void; visit:Visit;
  projects?:{id:string;directory?:string}[]; project?:string; title:string; applications:string[][];
  saved: Saved; edit:(change:Partial<Saved>)=>void;
};

const shortcuts={
  flows:[["route","HTTP"],["graphql_operation","GraphQL"],["message_topic",msg("События")],["queue",msg("Очереди")],["method","gRPC"],["rpc_contract",msg("Контракты gRPC")]],
  code:[["controller",msg("Контроллеры")],["service",msg("Сервисы")],["method",msg("Методы")],["file",msg("Файлы")]],
} as const;

export function listPage({tab,project,type,app,section,query}:Page):Page {
  return {tab,project,type,app,section,query};
}

function relativePath(item:Item) {
  return item.project && item.file?.startsWith(item.project+"/") ? item.file.slice(item.project.length+1) : item.file;
}

function source(item:Item) {
  if(item.type==="project") return msg("Корень проекта");
  const app=item.project && item.app?.startsWith(item.project+" / ") ? item.app.slice(item.project.length+3) : item.app;
  return [app && app!=="?" && app!==item.project && app,relativePath(item),item.line && "L"+item.line].filter(Boolean).join(" · ");
}

export function itemLocation(item:Item) {
  return [item.project,source(item)].filter(Boolean).join(" · ");
}

function ClearSaved({items,saved,edit,pins,done}:Pick<Props,"items"|"saved"|"edit"> & {pins:boolean;done:()=>void}) {
  const [confirm,setConfirm]=useState(false);
  const target=pins?"pins":"recent";
  const ids=new Set(items.map(n=>n.id));
  const remaining=saved[target].filter(id=>!ids.has(id));
  const count=saved[target].length-remaining.length;
  if(!count) return null;
  const action=pins?msg("Снять закладки"):msg("Очистить недавние");
  return <>
    <Button variant="link" onClick={()=>setConfirm(true)} aria-haspopup="dialog">{action}</Button>
    {confirm && <Dialog title={action} className="catalog-confirm" close={()=>setConfirm(false)}>
      <h2>{action}?</h2>
      <p>{pins?msg("Закладок в этой выборке"):msg("Записей в истории по текущим фильтрам")} · <b>{count}</b>.
        {" "}{pins?msg("История просмотров сохранится."):msg("Закладки сохранятся.")}</p>
      <div>
        <Button data-initial-focus variant="outline" onClick={()=>setConfirm(false)}>{msg("Отмена")}</Button>
        <Button variant="primary" onClick={()=>{
          setConfirm(false);
          edit({[target]:remaining});
          done();
        }}>{action}</Button>
      </div>
    </Dialog>}
  </>;
}

export function CatalogList({items,page,move,visit,projects,project,title,applications,saved,edit}:Props) {
  const input=useRef<HTMLInputElement>(null);
  const flows=page.tab==="flows", bookmarks=page.tab==="saved";
  const base=listPage(page);
  const query=page.query?.trim() ?? "";
  const section=bookmarks && (page.section==="pins" || page.section==="recent") ? page.section : undefined;
  const types=useMemo(()=>[...new Set(items.map(n=>n.type))].sort((a,b)=>(kinds[a]??a).localeCompare(kinds[b]??b,locale)),[items]);
  const scope=useMemo(()=>page.app ? items.filter(n=>inScope(n,{appId:page.app})) : items,[items,page.app]);
  const matches=useMemo(()=>query ? findItems(scope,query) : scope,[scope,query]);
  const counts=useMemo(()=>countByType(matches),[matches]);
  const results=useMemo(()=>page.type ? matches.filter(n=>n.type===page.type) : matches,[matches,page.type]);
  const pins=bookmarks ? results.filter(n=>saved.pins.includes(n.id)) : [];
  const recent=bookmarks ? results.filter(n=>saved.recent.includes(n.id)) : [];
  const list=section==="pins" ? pins : section==="recent" ? recent : results;
  const filters=page.type || page.project || page.query || page.app || section;
  const key=JSON.stringify(base);
  const changeType=(type:string)=>{
    const operation=types.some(t=>t===type && isOperation(t));
    move({...base,type,app:!type || operation ? page.app : undefined});
  };
  const searchLabel=bookmarks?msg("Поиск в избранном"):flows?msg("Поиск в API и событиях"):msg("Поиск в исходниках");
  const hint=bookmarks?msg("Звёздочкой отмечены закладки. В недавних видны до 20 последних объектов, включая закладки."):
    flows ? (page.app ? msg("Фильтр приложения действует только на HTTP и GraphQL.") : msg("Откройте запрос и проследите вызовы от обработчика до кода.")) :
    msg("Найдите файл, класс или метод. Для обзора целой функции приложения откройте «Модули».");
  return <div className="lib-content catalog-list">
    <div className="catalog-heading">
      <div><h2>{title}</h2><p>{hint}</p></div>
      {page.tab==="code" && <Button variant="outline" onClick={()=>move({tab:"code",mode:"files",project:page.project})}><Icon name="folder"/>{msg("Дерево файлов")}</Button>}
      {flows && <Button variant="outline" onClick={()=>move({tab:"infra",mode:"schedules",project:page.project})}><Icon name="clock"/>{msg("Расписания")}</Button>}
    </div>
    <div className="catalog-filter">
      <div className="catalog-fields">
        <SearchField input={input} label={searchLabel}
          placeholder={bookmarks?msg("Название, проект или файл"):flows?msg("Адрес, операция или событие"):msg("Имя класса, метода или файла")}
          value={page.query??""} change={query=>move({...base,query:cleanSearch(query)},!!page.query && !page.id)}
          onKeyDown={e=>{
            if(e.nativeEvent.isComposing)return;
            if(e.key==="Enter" || e.key==="ArrowDown"){
              e.preventDefault();
              document.querySelector<HTMLButtonElement>(".lib-results [data-id]")?.focus();
            } else if(e.key==="Escape" && page.query){
              e.preventDefault();
              e.stopPropagation();
              move({...base,query:undefined},true);
            }
          }}/>
        {projects && <Select label={msg("Проект")} value={page.project ?? ""} onChange={e=>move({...base,project:e.target.value,app:undefined})}>
          <option value="">{msg("Все проекты")}</option>
          {projects.map(p=><option key={p.id} value={p.id}>{p.directory??p.id}</option>)}
          {page.project && !projects.some(p=>p.id===page.project) && <option value={page.project}>{page.project}{" "+msg("· нет в отчёте")}</option>}
        </Select>}
        <Select label={msg("Тип объекта")} value={page.type ?? ""} onChange={e=>changeType(e.target.value)}>
          <option value="">{msg("Все типы")}</option>
          {types.map(t=><option key={t} value={t}>{flows && t==="method" ? "gRPC" : kinds[t] ?? t}</option>)}
          {page.type && !types.some(t=>t===page.type) && <option value={page.type}>{kinds[page.type] ?? page.type}{" "+msg("· нет данных")}</option>}
        </Select>
        {flows && (applications.length>1 || page.app) && <Select label={msg("Приложение для HTTP и GraphQL")} value={page.app ?? ""}
          onChange={e=>move({...base,app:e.target.value})}>
          <option value="">{msg("Все приложения")}</option>
          {applications.map(([id,label])=><option key={id} value={id}>{label}</option>)}
          {page.app && !applications.some(([id])=>id===page.app) && <option value={page.app}>{msg("Приложение не найдено")}</option>}
        </Select>}
      </div>
      <div className="catalog-types" role="group" aria-label={bookmarks?msg("Показывать"):msg("Быстрые фильтры")}>
        {bookmarks ? <>
          <Button variant="outline" aria-pressed={!section} onClick={()=>move({...base,section:undefined})}>{msg("Все")+" "}<span>{results.length}</span></Button>
          <Button variant="outline" aria-pressed={section==="pins"} onClick={()=>move({...base,section:"pins"})}>{msg("Закладки")+" "}<span>{pins.length}</span></Button>
          <Button variant="outline" aria-pressed={section==="recent"} onClick={()=>move({...base,section:"recent"})}>{msg("Недавние")+" "}<span>{recent.length}</span></Button>
        </> : shortcuts[flows?"flows":"code"].map(([type,name])=>types.some(t=>t===type) ?
          <Button key={type} variant="outline" aria-pressed={page.type===type} disabled={!counts[type] && page.type!==type}
            onClick={()=>changeType(page.type===type?"":type)}>
            {name}<span>{(counts[type]??0).toLocaleString(locale)}</span></Button>:null)}
        {filters && <Button className="catalog-reset" variant="link" onClick={()=>{move({tab:page.tab});input.current?.focus();}}>
          <Icon name="close" size={15}/>{msg("Сбросить фильтры")}</Button>}
      </div>
    </div>
    <Results key={key} items={list} selected={page.id} pins={saved.pins} visit={visit} project={project}
      empty={filters ? msg("Ничего не найдено. Измените запрос или сбросьте фильтры.") : bookmarks ?
        msg("Здесь пока нет объектов. Откройте карточку и нажмите «В избранное», чтобы сохранить её здесь.") :
        msg("В этом разделе пока нет объектов.")} saved={bookmarks}/>
    {bookmarks && <ClearSaved key={"clear"+key} items={list} saved={saved} edit={edit} pins={section==="pins"}
      done={()=>input.current?.focus()}/>}
  </div>;
}

export function Results({items,visit,selected,pins,project,saved,empty,summary,hint}:{
  items:Item[];visit:Visit;selected?:string;pins:string[];project?:string;saved?:boolean;empty?:string;summary?:(item:Item)=>React.ReactNode;hint?:(item:Item)=>string|undefined;
}) {
  const [limit,setLimit]=useState(resultLimit);
  return <div className="lib-results" data-limit={limit} onKeyDown={e=>{
    if(e.key!=="ArrowDown" && e.key!=="ArrowUp")return;
    e.preventDefault();
    const button=e.target as HTMLButtonElement;
    const next=e.key==="ArrowDown" ? button.nextElementSibling : button.previousElementSibling;
    if(next instanceof HTMLButtonElement) next.focus();
    else if(e.key==="ArrowUp") (document.querySelector<HTMLInputElement>(".catalog-filter input") ??
      document.querySelector<HTMLInputElement>(".lib-top input"))?.focus();
  }}>
    <p role="status">{items.length ? (msg("Найдено")+" ")+items.length : empty ?? msg("Здесь пока нет объектов. Попробуйте другой фильтр.")}</p>
    {items.slice(0,limit).map(n=>{
      const pinned=pins.includes(n.id);
      const path=source(n);
      const why=hint?.(n);
      const origin=n.project ?? project;
      const moduleResult=declaredModule(n) && !!origin;
      return <Button key={n.id} data-id={n.id} aria-pressed={n.id===selected}
        onClick={e=>{e.currentTarget.focus({preventScroll:true});visit(n);}}>
        {summary ? <Icon name="box" size={19}/> : <span className={"lib-type "+(n.severity ?? "")}>{n.severity ? severity[n.severity] : n.serviceReference ? msg("Ссылка на сервис") : n.type==="module" && !declaredModule(n) ? msg("Ссылка на модуль") : kinds[n.type] ?? n.type}</span>}
        <span className="catalog-result" data-module={moduleResult || undefined}>
          <strong>{n.type==="file" ? n.name || n.label : n.label}</strong>
          {moduleResult && <span className="catalog-project">{origin}</span>}
          {n.grpc && <small>gRPC · {n.grpc.service}.{n.grpc.rpc}</small>}
          {summary && <small className="module-summary">{summary(n)}</small>}
          {moduleResult && hint && <small className="module-summary">{why || msg("Прямых точек входа не найдено")}</small>}
          <small>{!moduleResult && origin && <span className="catalog-project">{origin}</span>}{" "}{path || (n.type==="folder" ? n.label : msg("Файл не указан"))}</small>
          {!moduleResult && why && <small className="match-reason">{why}</small>}
        </span>
        {(pinned || saved) && <span className="catalog-mark"><Icon name={pinned?"star":"clock"} size={16}/>
          <span className="sr-only">{pinned?msg("В закладках"):msg("Недавний объект")}</span></span>}
        <Icon name="right"/>
      </Button>;
    })}
    {items.length>limit && <Button variant="link" onClick={e=>{
      const parent=e.currentTarget.parentElement;
      setLimit(limit+50);
      requestAnimationFrame(()=>parent?.querySelectorAll<HTMLButtonElement>("[data-id]")[limit]?.focus());
    }}>{msg("Ещё")+" "}{Math.min(items.length-limit,50)}</Button>}
  </div>;
}
