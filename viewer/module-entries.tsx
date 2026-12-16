import { ModuleEffects } from "./module-effects";
import { requestEntry, type RequestIndex } from "../src/core/request-flow";
import { useMemo, useRef } from "react";
import type { CatalogIndex, Item } from "../src/core/impact";
import { scheduleSummary } from "../src/core/infrastructure";
import { msg,locale } from "./i18n";
import { Icon } from "./icon";
import type { Move, Page } from "./catalog";
import { declaredModule, kinds } from "./labels";
import { Results } from "./catalog-list";
import { address, cleanSearch, findItems } from "./find";
import { Button, SearchField, Select } from "./ui";

export type Entry = { item:Item; method:Item; conditional:boolean; owner:Item };
type Category = "http" | "graphql" | "rpc" | "jobs" | "events" | "unknown";
const groups:Record<Category,string> = {
  http:"HTTP", graphql:"GraphQL", rpc:"gRPC", jobs:msg("Расписание"), events:msg("Сообщения"), unknown:msg("Без адреса"),
};

// Follow declaration and handler edges only. Files, imports and injected
// dependencies can belong to different modules or applications.
function entries(catalog:CatalogIndex, module:Item) {
  const result = new Map<string, Entry>();
  for (const registration of catalog.outgoing.get(module.id) ?? []) {
    const optional = registration.type === "references" && registration.conditional === true;
    if (!optional && registration.type !== "contains" && registration.type !== "provides") continue;
    const implementations=registration.type==="provides" ?
      (catalog.outgoing.get(registration.to) ?? []).filter(e=>e.providerStrategy).map(e=>e.to) : [];
    for (const id of [registration.to,...implementations]) {
      const owner=catalog.nodes.get(id);
      if (owner) collect(owner,optional);
    }
  }
  function collect(owner:Item,optional:boolean) {
    for (const edge of catalog.outgoing.get(owner.id) ?? []) {
      const method = catalog.nodes.get(edge.to);
      if (edge.type !== "has_method" || !method) continue;
      if (method.grpc && (!optional || !result.has(method.id))) {
        const item={...method,label:method.grpc.service+"."+method.grpc.rpc};
        result.set(method.id,{item,method,owner,conditional:optional});
      }
      for (const link of catalog.incoming.get(method.id) ?? []) {
        if (!["handles","schedules","delivers_to"].includes(link.type)) continue;
        const item = catalog.nodes.get(link.from);
        if (!item) continue;
        const key = JSON.stringify([item.id,method.id]);
        const conditional = optional || !!link.conditional;
        if (!result.has(key) || !conditional) result.set(key,{item,method,owner,conditional});
      }
    }
  }
  const byKind:Record<Category,Entry[]> = {http:[],graphql:[],rpc:[],jobs:[],events:[],unknown:[]};
  for (const entry of result.values()) {
    const type = entry.item.type;
    const kind = entry.item.grpc ? "rpc" : type === "route" ? "http" : type === "graphql_operation" ? "graphql" :
      type === "scheduled_job" ? "jobs" : type === "unresolved_operation" ? "unknown" : "events";
    byKind[kind].push(entry);
  }
  return (Object.keys(groups) as Category[]).filter(k=>byKind[k].length).map(kind=>({
    kind, rows:byKind[kind].sort((a,b)=>a.owner.label.localeCompare(b.owner.label) || a.item.label.localeCompare(b.item.label)),
  }));
}

type ModuleData = {sections:ReturnType<typeof entries>; text:string};
const cache=new WeakMap<CatalogIndex,Map<string,ModuleData>>();
function moduleData(catalog:CatalogIndex,item:Item) {
  let lookup=cache.get(catalog);
  if (!lookup) cache.set(catalog,lookup=new Map());
  let data=lookup.get(item.id);
  if (!data) {
    const sections=entries(catalog,item);
    const names=sections.flatMap(group=>group.rows.flatMap(row=>[row.item.label,row.method.label]));
    for (const edge of catalog.outgoing.get(item.id) ?? []) {
      if (edge.type==="provides" || edge.type==="contains") names.push(catalog.nodes.get(edge.to)?.label ?? "");
    }
    data={sections,text:names.join("\n")};
    lookup.set(item.id,data);
  }
  return data;
}

export function moduleMatch(catalog:CatalogIndex,item:Item,query:string) {
  if (!declaredModule(item)) return "";
  const {text}=moduleData(catalog,item);
  const match=address(query);
  return match && text.split("\n").some(label=>match(label)) ? text+"\n"+query : text;
}

export function moduleOverview(catalog:CatalogIndex,item:Item) {
  if(!declaredModule(item))return;
  const {sections}=moduleData(catalog,item);
  if(!sections.length)return;
  const apps=new Set(sections.flatMap(s=>s.rows.map(r=>r.item.app).filter(app=>app && app!=="?")));
  return [...apps,...sections.map(s=>groups[s.kind]+" × "+s.rows.length)].join(" · ");
}

export function moduleHint(catalog:CatalogIndex,item:Item,query?:string) {
  if (!query || !declaredModule(item) || item.label.toLowerCase().includes(query.toLowerCase())) return;
  const match=address(query);
  const terms=query.toLowerCase().split(/\s+/).filter(term=>!item.project?.toLowerCase().includes(term));
  return moduleData(catalog,item).text.split("\n").find(label=>match?.(label) ||
    (terms.length>0 && terms.every(term=>label.toLowerCase().includes(term))));
}

export function ModuleList({items,page,move,catalog,visit,pins,projects}:{
  items:Item[]; page:Page; move:Move; catalog:CatalogIndex; visit:(item:Item,line?:number)=>void;
  pins:string[]; projects?:{id:string;directory?:string}[];
}) {
  const input=useRef<HTMLInputElement>(null);
  const query=page.query?.trim();
  const modules=useMemo(()=>items.filter(declaredModule).sort((a,b)=>a.label.localeCompare(b.label)),[items]);
  const matches=useMemo(()=>query ? findItems(modules,query,n=>moduleMatch(catalog,n,query)) :
    modules,[modules,catalog,query]);
  const list=matches.filter(n=>!page.section || moduleData(catalog,n).sections.some(g=>g.kind===page.section));
  const base={tab:"modules",project:page.project,query:page.query,section:page.section};
  const filters=query || page.project || page.section;
  return <div className="lib-content catalog-list module-list">
    <div className="catalog-heading"><div><h2>{msg("Модули")}</h2>
      <p>{msg("Найдите часть приложения и посмотрите её запросы, обработчики и зависимости.")}</p>
    </div></div>
    <div className="catalog-filter">
      <div className="catalog-fields">
        <SearchField input={input} value={page.query ?? ""} label={msg("Поиск модулей")}
          placeholder={msg("Модуль, маршрут или класс")}
          change={value=>move({...base,query:cleanSearch(value)},!!page.query && !page.id)}
          onKeyDown={e=>{
            if (e.nativeEvent.isComposing) return;
            if (e.key==="Enter" || e.key==="ArrowDown") {
              e.preventDefault();
              if (e.key==="Enter" && list.length===1) visit(list[0]);
              else document.querySelector<HTMLButtonElement>(".module-list [data-id]")?.focus();
            } else if (e.key==="Escape" && query) {
              e.preventDefault(); e.stopPropagation(); move({...base,query:undefined},true);
            }
          }}/>
        {projects && <Select label={msg("Проект")} value={page.project ?? ""}
          onChange={e=>move({...base,project:e.target.value})}>
          <option value="">{msg("Все проекты")}</option>
          {projects.map(p=><option key={p.id} value={p.id}>{p.directory??p.id}</option>)}
        </Select>}
      </div>
      <div className="catalog-types" role="group" aria-label={msg("Входы в модуль")}>
        {(Object.keys(groups) as Category[]).map(kind=>{
          const count=matches.filter(n=>moduleData(catalog,n).sections.some(g=>g.kind===kind)).length;
          if (!count && page.section!==kind) return null;
          return <Button key={kind} variant="outline" aria-pressed={page.section===kind}
            onClick={()=>move({...base,section:page.section===kind ? undefined : kind})}>{groups[kind]}</Button>;
        })}
        {filters && <Button className="catalog-reset" variant="link" onClick={()=>move({tab:"modules"})}>
          <Icon name="close" size={15}/>{msg("Сбросить фильтры")}</Button>}
      </div>
    </div>
    <Results key={JSON.stringify(base)} items={list} selected={page.id} pins={pins} visit={visit}
      summary={item=>{
        const {sections}=moduleData(catalog,item);
        const match=moduleHint(catalog,item,query);
        return <>{match && <span className="module-match">{msg("Совпадение")} · {match}</span>}
          {sections.map(s=>groups[s.kind]+" "+s.rows.length).join("  ·  ") || msg("Прямых точек входа не найдено")}
        </>;
      }}
      empty={!modules.length ? msg("Здесь не найдены объявления @Module. Проверьте выбранный проект и его файлы.") :
        msg("Ничего не найдено. Измените запрос или сбросьте фильтры.")}/>
    {!modules.length && <Button variant="outline" onClick={()=>move({tab:"code",project:page.project,mode:"files"})}>
      <Icon name="folder"/>{msg("Дерево файлов")}</Button>}
  </div>;
}

const reasons={
  conditional:msg("Подключается по условию"), dynamic:msg("Состав зависит от конфигурации"),
  factory:msg("Результат фабрики неизвестен"), cycle:msg("Не удалось раскрыть вложенный список"),
  unresolved:msg("Объявление не найдено"), ambiguous:msg("Несколько одноимённых классов"),
  external:msg("Внешний пакет"),
};
const fields={module:"@Module",middleware:"Middleware",controllers:msg("Контроллеры"),providers:msg("Провайдеры"),
  exports:msg("Экспорт"),imports:msg("Импорт")};

export function ModuleEntries({index,catalog,module,open,visit,page,move}:{
  catalog:CatalogIndex; module:Item; index:RequestIndex; open:(id:string,handler:string,via?:number[])=>void; visit:(item:Item,line?:number)=>void; page:Page; move:Move;
}) {
  const input=useRef<HTMLInputElement>(null);
  const {sections}=moduleData(catalog,module);
  const allEntries=useMemo(()=>sections.flatMap(g=>g.rows),[sections]);
  const issues=module.moduleIssues ?? [];
  const outgoing=catalog.outgoing.get(module.id) ?? [];
  const incoming=catalog.incoming.get(module.id) ?? [];
  const links=(title:string,items:Item[])=>items.length>0 && <section className="module-members">
    <h3>{title} · {items.length}</h3>
    {items.map(item=><div key={item.id}><Button className="lib-row" onClick={()=>visit(item)}>
      <Icon name={item.type==="module"?"box":"call"}/>
      <span>{item.label}<small>{kinds[item.type]}{item.type==="module" && !declaredModule(item) ?
        " · "+msg("Только ссылка на модуль") : item.file && " · "+item.file}</small></span><Icon name="right"/>
    </Button>
    {items===providers && (catalog.outgoing.get(item.id) ?? []).map(edge=>{
      const target=edge.providerStrategy && catalog.nodes.get(edge.to);
      return target && <Button key={edge.id} className="lib-row provider-binding" onClick={()=>visit(target)}>
        <Icon name="right"/><span><small>{msg("Реализация")} · {edge.providerStrategy}</small>
          {target.label}<small>{target.file}{target.line && " · L"+target.line}</small></span><Icon name="file"/>
      </Button>;
    })}</div>)}
  </section>;
  const members=(type:string)=>outgoing.flatMap(e=>e.type===type ? catalog.nodes.get(e.to) ?? [] : []);
  const parts=members("contains"),providers=members("provides"),possible=outgoing.flatMap(e=>
    e.type==="references" && e.conditional ? catalog.nodes.get(e.to) ?? [] : []);
  const owners=useMemo(()=>[module,...(catalog.outgoing.get(module.id) ?? []).flatMap(edge=>
    edge.type==="contains" || edge.type==="provides" || edge.conditional ? catalog.nodes.get(edge.to) ?? [] : []),
    ...allEntries.map(e=>e.owner)],[module,catalog,allEntries]);
  const imports=members("imports"),exports=members("exports");
  const usedBy=incoming.flatMap(e=>e.type==="imports" ? catalog.nodes.get(e.from) ?? [] : []);
  const tabs=[["entries",msg("Точки входа")],["members",msg("Состав")],["links",msg("Зависимости")],["resources",msg("Данные и вызовы")],["report",msg("Границы анализа")]];
  const current=tabs.some(([id])=>id===page.moduleView) ? page.moduleView : "entries";
  const filter=page.entryQuery?.trim().toLowerCase() ?? "";
  const change=(next:Partial<Page>)=>move({...page,...next},true);
  const match=address(filter);
  const visible=sections.filter(s=>!page.entryType || page.entryType===s.kind).map(group=>({...group,
    rows:group.rows.filter(r=>!filter || match?.(r.item.label) || [r.item.label,r.method.label,r.owner.label].some(v=>v.toLowerCase().includes(filter)))
  })).filter(s=>s.rows.length);
  return <section className="module-entries" aria-label={msg("Модуль")+" · "+module.label}>
    <div className="module-tabs" role="group" aria-label={msg("Разделы модуля")}>
      {tabs.map(([id,name])=><Button key={id} aria-pressed={current===id} onClick={()=>change({moduleView:id})}>
        {name}{id==="report" && issues.length>0 && <span>{issues.length}</span>}
      </Button>)}
    </div>
    {current==="resources" ? <ModuleEffects entries={allEntries} {...{index,catalog,page,owners,open,visit,change}}/> :
      current==="members" ? <>
      {links(msg("Контроллеры"),parts)}{links(msg("Провайдеры"),providers)}{links(msg("Подключаются по условию"),possible)}
      {!parts.length && !providers.length && !possible.length && <p>{msg("У модуля нет распознанных контроллеров или провайдеров.")}</p>}
    </> : current==="links" ? <>
      {links(msg("Импортирует"),imports)}{links(msg("Экспортирует"),exports)}
      {links(msg("Кто импортирует модуль"),usedBy)}
      {!imports.length && !exports.length && !usedBy.length && <p>{msg("Связи в этом снимке не найдены.")}</p>}
    </> : current==="report" ? <>
      <p>{issues.length ? msg("Здесь видно, какие части модуля требуют проверки. Внешние пакеты могут работать без ошибок, но их код не входит в снимок.") :
        msg("Показаны объявления в коде. Состав при запуске зависит от настроек приложения.")}</p>
      <div className="module-audit">
        {issues.map((issue,i)=><div key={i}>
          <strong>{reasons[issue.reason]}</strong>
          <span>{fields[issue.field]}{issue.name && " · "+issue.name}</span>
          <small>{issue.file} · L{issue.line}</small>
        </div>)}
        {!issues.length && <p>{msg("В распознанных регистрациях нет замечаний.")}</p>}
      </div>
    </> : !sections.length ? <>
      <p>{msg("Для этого модуля в коде не найдено привязанных обработчиков.")}</p>
      <Button variant="outline" onClick={()=>change({moduleView:"members"})}>{msg("Посмотреть состав")}</Button>
    </> : <>
      <div className="module-totals">
        {sections.map(({kind,rows})=><Button key={kind} variant="outline" aria-pressed={page.entryType===kind}
          onClick={()=>change({entryType:page.entryType===kind?undefined:kind})}>{groups[kind]} <b>{rows.length}</b></Button>)}
      </div>
      <SearchField input={input} value={page.entryQuery ?? ""} label={msg("Поиск в модуле")}
        placeholder={msg("Маршрут, контроллер или метод")} change={entryQuery=>change({entryQuery:cleanSearch(entryQuery)})}/>
      {visible.length ? <p>{visible.some(g=>["http","graphql","unknown","rpc"].includes(g.kind)) ?
        msg("Выберите запрос, чтобы проследить вызовы до данных и ответа.") :
        msg("Выберите событие или задачу, чтобы проследить обработку.")}</p> :
        <div role="status"><p>{msg("В модуле нет точек входа с такими фильтрами.")}</p>
          <Button variant="link" onClick={()=>change({entryType:undefined,entryQuery:undefined})}>{msg("Сбросить фильтры")}</Button>
        </div>}
      {visible.map(({kind,rows})=>{
        const request=kind==="http" || kind==="graphql" || kind==="unknown";
        return <div key={kind} className="entry-group" id={"entries-"+kind}>
          <h4>{groups[kind]} · {rows.length}</h4>
          {rows.map(({item,method,owner,conditional},i)=><div key={JSON.stringify([item.id,method.id])}>
            {owner.id!==rows[i-1]?.owner.id && <b className="entry-owner">{owner.label}</b>}
            <Button className="lib-row" onClick={()=>requestEntry(index,item.id) ? open(item.id,method.id) : visit(item)}>
              <span><strong>{item.label}</strong>
                <small>{method.label}</small>
                {kind==="jobs" && item.ops && <small>{[scheduleSummary(item.ops,locale),item.ops.expression,item.ops.timeZone].filter(Boolean).join(" · ")}</small>}
                {item.app && item.app!=="?" && <small>{msg("Приложение")} · {item.app}</small>}
                {conditional && <small className="entry-condition">{msg("Подключается по условию")}</small>}
              </span>
              <Icon name={requestEntry(index,item.id)?"play":"right"}/>
            </Button>
            {!request && kind!=="rpc" && <><Button className="entry-handler" variant="link" onClick={()=>visit(item)}>{msg("Условия запуска")}</Button>
              <Button className="entry-handler" variant="link" onClick={()=>visit(method)}>
              <Icon name="handler"/>{msg("К обработчику")}</Button></>}
          </div>)}
        </div>;
      })}
    </>}
  </section>;
}
