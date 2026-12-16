import { cleanSearch, findItems } from "./find";
import { indexDatabase } from "../src/core/database";
import { fieldText } from "./data-fields";
import { ClientCallers } from "./clients";
import { msg } from "./i18n";
import { useMemo, useRef, useState } from "react";
import { getImpact, impactMarkdown, reviewImpact, type CatalogIndex, type ImpactKind,
  type ImpactPath, type ImpactResult, type Item } from "../src/core/impact";
import { tableBranches } from "../src/core/table-requests";
import type { RequestIndex } from "../src/core/request-flow";
import { effectLabel } from "./effect-label";
import type { Choose, Page } from "./catalog";
import { Icon } from "./icon";
import { reasons } from "./labels";
import { Button, SearchField, Select } from "./ui";
import "./impact.css";

const names:Record<ImpactKind,string> = {
  field:msg("Чтение поля"), operation:msg("Зависимость от RPC"), read:msg("Чтение"), write:msg("Запись"),
  call:msg("Вызов"), receive:msg("Получение"), publish:msg("Публикация"), potential:msg("Возможное влияние"),
};
const advice:Record<ImpactKind,string> = {
  field:msg("Сверьте ответ с изменённым полем и со значением по умолчанию."),
  operation:msg("Проверьте преобразование ответа и косвенные обращения к полю."),
  read:msg("Сравните результат чтения до и после изменения."),
  write:msg("Проверьте сохранённые значения и откат при ошибке."),
  call:msg("Сравните ответ и обработку ошибок для этого входа."),
  receive:msg("На тестовом стенде повторите событие и проверьте защиту от дублей."),
  publish:msg("Сверьте отправляемые данные с контрактом подписчика."),
  potential:msg("Проверьте динамические связи и воспроизведите сценарий вручную."),
};
const warnings:Record<string,string> = {
  incomplete_workspace:msg("Часть системы не подтверждена."), contract_uncertain:msg("Связь с версией контракта не подтверждена."),
  table_only:msg("Видны обращения к таблице. Какие из них затрагивают колонку, неизвестно."),
  cycle:msg("Встретился цикл. Повторный шаг пропущен, остальные ветки проверены."),depth:msg("Достигнута заданная глубина."),limit:msg("Достигнут лимит путей."),
  missing_source:msg("Часть исходников недоступна."),unknown_project:msg("Проект отсутствует в снимке."),
};
function describeGaps(gaps:ImpactResult["gaps"]) {
  if (!gaps) return warnings.incomplete_workspace;
  return [gaps.missing && (msg("Недоступно проектов ·")+" ")+gaps.missing,
    gaps.unresolved && (msg("Без подтверждённого адресата ·")+" ")+gaps.unresolved,
    gaps.external && (msg("Внешних направлений ·")+" ")+gaps.external,
    gaps.packages && (msg("Без подтверждённой версии ·")+" ")+gaps.packages,
    gaps.issues && (msg("Замечаний по составу ·")+" ")+gaps.issues].filter(Boolean).join(". ");
}
export const testBasis = { call:msg("Вызов"), declaration:msg("Объявление"), import:msg("Импорт"), unknown:msg("Связь без строки") };
type Visit = (item:Item,line?:number)=>void;
type Props = { index:RequestIndex; choose:Choose; item:Item; catalog:CatalogIndex; page:Page; move:(value:Page)=>void; visit:Visit };

function download(result:ImpactResult,access?:string) {
  const href = URL.createObjectURL(new Blob([impactMarkdown(result,access)], {type:"text/markdown"}));
  const a = document.createElement("a");
  a.href = href;
  a.download = "atlas-impact.md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 5000);
}

function Proof({path,catalog,visit}:{path:ImpactPath;catalog:CatalogIndex;visit:Visit}) {
  const {source,contract:rpc,delivery}=path;
  const caller=rpc && catalog.nodes.get(rpc.caller);
  const code=path.kind==="field" ? rpc?.lines[0] : rpc?.call.startLine;
  const line=caller?.id===source.id ? code : undefined;
  return <div className="ia-proof" data-source={source.id}>
    <Button className="lib-row" onClick={()=>visit(source,line)}>
      <Icon name={source.type==="method" ? "call":delivery ? "publish":"entry"}/>
      <span>{source.label}
        {source.app && source.app!=="?" && <small>{msg("Приложение")} · {source.app}</small>}
        {path.inferred && !delivery && !["operation","potential"].includes(path.kind) && <small className="ia-caution">{msg("По косвенным признакам")}</small>}
        {delivery && <small>{msg("Группа")+" "}{delivery.group}{" "+msg("· Реплик")+" "}{delivery.replicas ?? "?"} · {delivery.cluster}</small>}
        {path.outbox && <small>{msg("Через outbox ·")+" "}{path.outbox}</small>}
        <small>{path.path.slice(1).map(id=>catalog.nodes.get(id)?.label ?? id).join(" → ")}</small>
      </span>
      <Icon name="right"/>
    </Button>
    {rpc && caller && <div className="ia-reason">
      <Button variant="link" onClick={()=>visit(caller,code)}>
        <Icon name="file" size={14}/>{rpc.call.file} · {path.kind==="field" ? rpc.lines.map(l=>"L"+l).join(", ") : "L"+code}
      </Button>
      <small>{msg("Пакет")+" "}{rpc.packageVersion ?? "?"} · Lock {rpc.installed ?? "?"}{" "+msg("· Схема")+" "}{rpc.version ?? "?"}</small>
      {rpc.reason && <small className="ia-caution">{reasons[rpc.reason] ?? rpc.reason}</small>}
    </div>}
  </div>;
}

function Checks({review,visit,catalog}:{review:ReturnType<typeof reviewImpact>;visit:Visit;catalog:CatalogIndex}) {
  const {tests,checks}=review;
  return <>
    <h3>{msg("Связанные тесты")+" "}<small>{tests.length}</small></h3>
    <small>{tests.length ? msg("По исходникам. Данных о запуске и покрытии нет.") : msg("В этой области связанные тесты не найдены.")}</small>
    {tests.map(t=><div className="ia-test" key={t.id}>
      <Button className="lib-row" onClick={()=>visit(t)}><Icon name="file"/><span>{t.file ?? t.label}</span><Icon name="right"/></Button>
      {t.evidence.slice().sort((a,b)=>(a.line ?? 0)-(b.line ?? 0)).map(s=>{
        const target=catalog.nodes.get(s.targetId);
        return target && <Button key={s.edgeId+s.basis+s.line} variant="link" onClick={()=>visit(target)}>
          <span>{s.line ? "L"+s.line : "—"}</span>{testBasis[s.basis]} · {target.label}
        </Button>;
      })}
    </div>)}
    <h3>{msg("Проверить вручную")+" "}<small>{checks.length}</small></h3>
    {checks.map(c=>{
      const target=catalog.nodes.get(c.id);
      return target && <Button key={c.id+c.kind} className="lib-row" onClick={()=>visit(target)}>
        <Icon name="path"/><span>{c.label}<small>{advice[c.kind]}</small></span><Icon name="right"/>
      </Button>;
    })}
  </>;
}

const depths=["1","2","4","8","12","20","32"];

const roles={data:msg("Данные операции"),select:msg("Выбранные поля"),where:msg("Условия отбора"),input:msg("Данные из переменной"),result:msg("Свойства результата")};
function VerifyAccess({index,table,choose,access,project,page,move}:Pick<Props,"index"|"choose"|"page"|"move">&{table:string;access?:string;project?:string}) {
  const input=useRef<HTMLInputElement>(null);
  const field=page.field==="*" ? undefined : page.field;
  const role=(Object.keys(roles) as (keyof typeof roles)[]).find(k=>k===page.fieldRole);
  const [query,filter]=useState("");
  const [limit,show]=useState(12);
  const hits=useMemo(()=>tableBranches(index,table,true).map(hit=>{
    const {route,handler,label}=hit;
    const context=effectLabel(index,{target:handler,label},hit.hit);
    const {action}=hit.hit;
    const text=[route.label,route.app?.name,route.project,action.operation,action.site.file,fieldText(action.site.fields),...context.path].join(" ").toLowerCase();
    const {file,startLine,offset}=action.site;
    return {...hit,context,text,site:[file,startLine,offset].join("#")};
  }),[index,table]);
  const term=query.trim().toLowerCase();
  const scoped=hits.filter(row=>(!page.impactEntry || row.route.id===page.impactEntry) && (!project || row.route.project===project) &&
    (!access || row.hit.action.kind===access));
  const fields=(row:typeof hits[number])=>row.hit.action.site.fields;
  const keys=(row:typeof hits[number])=>Object.values(fields(row)??{}).flat();
  const options=[...new Set(scoped.flatMap(keys))].sort();
  const unknown=scoped.filter(row=>!keys(row).length);
  const named=field==="?"?unknown:field?scoped.filter(row=>keys(row).includes(field)):scoped;
  const related=named.filter(row=>!role || !field || field==="?" || fields(row)?.[role]?.includes(field));
  const sites=new Map<string,{label:string;file:string;entries:Set<string>}>();
  for(const row of related) {
    const {file,startLine}=row.hit.action.site;
    const value=sites.get(row.site) ?? {label:row.context.caller+" · L"+startLine,file,entries:new Set<string>()};
    value.entries.add(row.route.id);
    sites.set(row.site,value);
  }
  const active=page.at ? sites.get(page.at) : undefined;
  const matches=related.filter(row=>(!page.at || row.site===page.at) && row.text.includes(term));
  const distinct=(rows:typeof hits)=>new Set(rows.map(r=>r.route.id));
  const change=(field:string,fieldRole?:string)=>{show(12);filter("");move({...page,field,fieldRole,at:undefined});};
  return <div className="ia-verify">
    <p>{msg("Поиск от входов до таблицы по исходному коду. Учитываются отдельные ветки и фоновые задачи независимо от глубины и размера списка ниже.")}</p>
    {(!!options.length || field) && <div className="ia-field">
      <label>{msg("Поле в коде")}
        <Select label={msg("Поле в коде")} value={field??"*"} onChange={e=>change(e.target.value)}>
          <option value="*">{msg("Все обращения")}</option>
          <option value="?">{msg("Поля не указаны явно")} · {distinct(unknown).size} {msg("входов")}</option>
          {field && field!=="?" && !options.includes(field) && <option value={field}>{field}</option>}
          {options.map(k=><option key={k} value={k}>{k}</option>)}
        </Select>
      </label>
      {field && field!=="?" && <div className="client-filters">
        <Button variant="outline" aria-pressed={!role} onClick={()=>change(field)}>{msg("Все входы")} · {distinct(named).size}</Button>
        {(Object.keys(roles) as (keyof typeof roles)[]).filter(k=>k===role || named.some(r=>fields(r)?.[k]?.includes(field))).map(k=><Button variant="outline" key={k}
          aria-pressed={role===k} onClick={()=>change(field,k)}>{roles[k]} · {distinct(named.filter(r=>fields(r)?.[k]?.includes(field))).size}</Button>)}
      </div>}
      {role==="input" && <p>{msg("Поля найдены в объекте, который передаётся в операцию. Проверьте условия присваивания в коде.")}</p>}
      {role==="result" && <p>{msg("Код обращается к свойству полученной записи. Оно может вычисляться моделью.")}</p>}
      <p>{msg("Из кода видны только явно указанные ключи. Имена свойств могут отличаться от колонок базы.")} {msg("Один вход может попасть в несколько групп. Отсутствие ключа не исключает обращение к полю.")}</p>
    </div>}
    {field && (sites.size>0 || page.at) && <div className="ia-field ia-sites">
      <label>{msg("Где обращаются к таблице")} · {sites.size}
        <Select label={msg("Место в коде")} value={page.at ?? ""} onChange={e=>{
          show(12);filter("");move({...page,at:e.target.value || undefined});
        }}>
          <option value="">{msg("Все места в коде")} · {distinct(related).size} {msg("входов")}</option>
          {page.at && !active && <option value={page.at}>{msg("Место не найдено в этой выборке")}</option>}
          {[...sites].map(([id,site])=><option key={id} value={id}>{site.label} · {site.entries.size} {msg("входов")}</option>)}
        </Select>
      </label>
      {active && <p>{active.file}</p>}
      {distinct(related).size>sites.size && <p>{msg("Несколько входов могут вести к одной строке кода. Выберите место, чтобы увидеть пути к нему.")}</p>}
    </div>}
    <SearchField input={input} label={msg("Проверить обращение к таблице")} placeholder={msg("Маршрут, метод, поле или файл")}
      value={query} change={value=>{filter(value);show(12);}}/>
    <p role="status">{msg("Входов")} · {distinct(matches).size} · {msg("Примеры путей")} · {matches.length}</p>
    {field && !!matches.length && <ClientCallers index={index} entries={distinct(matches)} move={move}/>}
    {matches.slice(0,limit).map(({route,handler,hit,context},i)=><Button className="lib-row" key={i}
      onClick={()=>choose(route.id,hit.via.length+1,undefined,handler,hit.via)}>
      <span><strong>{route.label}</strong><small>{[route.project,context.kind,context.context].filter(Boolean).join(" · ")}</small>
      {hit.action.site.fields && <small>{fieldText(hit.action.site.fields)}</small>}
      <small>{context.ownerPath} · L{hit.action.site.startLine}</small></span><Icon name="right"/></Button>)}
    {matches.length>limit && <Button variant="link" onClick={()=>show(limit+24)}>{msg("Ещё пути")}</Button>}
    {!matches.length && <p>{msg("В пределах поиска пути не найдены. Проверьте внешние вызовы и динамические связи вручную.")}</p>}
  </div>;
}

// Restrict every section, including downloaded checks, to the selected proofs.
function focusEntry(result:ImpactResult,id:string,catalog:CatalogIndex):ImpactResult {
  const paths=result.paths.filter(p=>p.source.id===id);
  const targets=new Map<string,Set<ImpactKind>>();
  for(const {path,kind} of paths)for(const node of path) {
    const owners=(catalog.incoming.get(node)??[]).filter(e=>e.type==="has_method").map(e=>e.from);
    for(const key of [node,...owners]){
      const kinds=targets.get(key)??new Set();
      kinds.add(kind);
      targets.set(key,kinds);
    }
  }
  const tests=result.tests.flatMap(t=>{
    const evidence=t.evidence.flatMap(e=>{
      const kinds=targets.get(e.targetId);
      if(!kinds)return [];
      const matching=e.kinds.filter(k=>kinds.has(k));
      return !e.kinds.length || matching.length?[{...e,kinds:matching}]:[];
    });
    return evidence.length?[{...t,evidence}]:[];
  });
  const groups=result.groups.filter(g=>g.entries.includes(id)).map(g=>({...g,count:1,entries:[id]}));
  return {...result,paths,groups,tests,checks:result.checks.filter(c=>c.id===id)};
}

function EntryPicker({choices,focus,pick}:{choices:Item[];focus?:Item;pick:(id?:string)=>void}){
  const input=useRef<HTMLInputElement>(null);
  const [query,setQuery]=useState("");
  const [limit,show]=useState(6);
  const matches=query.trim() ? findItems(choices,query) : [];
  const label=msg("Какой вход проверить");
  return <div className="ia-entry">
    {focus?<div className="ia-selected">
      <span>{focus.label}<small>{focus.project}</small></span>
      <Button variant="outline" onClick={()=>pick()}>{msg("Все входы")} · {choices.length}</Button>
    </div>:<>
      <SearchField input={input} label={label} placeholder={msg("Найти вход по адресу или названию")}
        value={query} change={value=>{setQuery(cleanSearch(value));show(6);}}
        onKeyDown={event=>{
          if(event.key==="Escape" && query){event.stopPropagation();setQuery("");}
          if(event.key==="Enter" && matches.length===1)pick(matches[0].id);
        }}/>
      {query.trim() && <>
        <small role="status">{msg("Найдено")} · {matches.length}</small>
        {matches.slice(0,limit).map(n=><Button key={n.id} className="lib-row" onClick={()=>pick(n.id)}>
          <span>{n.label}<small>{[n.project,n.app].filter(Boolean).join(" · ")}</small></span><Icon name="right"/>
        </Button>)}
        {matches.length>limit && <Button variant="link" onClick={()=>show(limit+20)}>{msg("Ещё результаты")}</Button>}
      </>}
    </>}
  </div>;
}

function RecordReferences({catalog,item,visit}:Pick<Props,"catalog"|"item"|"visit">) {
  const links=useMemo(()=>{
    const tables=indexDatabase(catalog,item.project);
    const target=tables.get(item.id);
    return (target?.links??[]).flatMap(link=>{
      const from=tables.get(link.from);
      return from && link.to===item.id && link.kind==="fk" ? [{link,from}] : [];
    });
  },[catalog,item]);
  if(!links.length)return null;
  return <details className="ia-links">
    <summary>{msg("Какие таблицы ссылаются на запись")} · {new Set(links.map(l=>l.from.item.id)).size}</summary>
    <p>{msg("Это внешние ключи из схемы. Чтобы проверить одну запись, найдите её ключ в указанных полях. Содержимое базы Atlas не читает.")}</p>
    {links.map(({from,link})=><Button key={link.id} className="lib-row" onClick={()=>visit(from.item)}>
      <span>{[from.schema,from.name].filter(Boolean).join(".")}.{link.source.join(", ")}
        <small>→ {item.label}.{link.target.join(", ")}</small></span><Icon name="right"/>
    </Button>)}
  </details>;
}

export function Impact({index,choose,item,catalog,page,move,visit}:Props) {
  const verify=!!page.field;
  const overview=item.type==="table" || item.type==="module";
  const allEntries=overview && (!page.impactDepth && !page.impactLimit || page.impactDepth==="all");
  const depth=allEntries ? "all" : depths.includes(page.impactDepth ?? "") ? page.impactDepth : "12";
  const project=page.consumer;
  const cap=page.impactLimit==="1000" ? 1000 : 200;
  const entryProofsOnly=page.impactLimit==="entries";
  const full=useMemo(()=>getImpact(catalog,item.id,{project,depth:allEntries?undefined:Number(depth),limit:cap,entryProofsOnly,allEntries}),
    [catalog,item.id,project,depth,cap,entryProofsOnly,allEntries]);
  const choices=useMemo(()=>allEntries?[...new Set(full.groups.flatMap(g=>g.entries))]
    .flatMap(id=>catalog.nodes.get(id)??[]).sort((a,b)=>a.label.localeCompare(b.label)):[],[catalog,full,allEntries]);
  const focus=choices.find(c=>c.id===page.impactEntry);
  const result=useMemo(()=>focus?focusEntry(full,focus.id,catalog):full,[focus,full,catalog]);
  const {paths,groups}=result;
  const kinds=[...new Set(groups.map(g=>g.kind))];
  const access=kinds.find(k=>k===page.access);
  const compare=item.type==="rpc_field" && kinds.length>1 && kinds.length<=3 && groups.every(g=>g.entries.length);
  const count=(kind?:ImpactKind)=>new Set(groups.filter(g=>!kind || g.kind===kind).flatMap(g=>g.entries)).size;
  const review=reviewImpact(result,access);
  const visible=groups.filter(g=>!access || g.kind===access);
  const filtered=paths.filter(p=>!access || access===p.kind);
  const entries=new Set(visible.flatMap(g=>g.entries));
  const directCount=new Set(visible.filter(g=>g.kind==="read" || g.kind==="write").flatMap(g=>g.entries)).size;
  const notice=result.warnings.filter(w=>w!=="incomplete_workspace" && !(allEntries && w==="cycle"));
  const [limit,setLimit]=useState(20);
  const checks=page.review==="tests";
  const change=(next:Partial<Page>)=>{setLimit(20);move({...page,access:undefined,at:undefined,impactEntry:focus?.id,...next});};
  const first=new Set<ImpactPath>();
  const seen=new Set<string>();
  for (const p of filtered) if(entries.has(p.source.id) && !seen.has(p.kind+"|"+p.source.id)) {
    first.add(p);seen.add(p.kind+"|"+p.source.id);
  }
  const ordered=filtered.slice().sort((a,b)=>Number(first.has(b))-Number(first.has(a)) ||
    Number(entries.has(b.source.id))-Number(entries.has(a.source.id)) || kinds.indexOf(a.kind)-kinds.indexOf(b.kind));
  const shown=ordered.slice(0,limit);
  const directories=new Map(index.workspace?.projects.map(p=>[p.id,p.directory??p.id]));
  const scopes=new Map<string,number>();
  for(const id of entries){
    const n=catalog.nodes.get(id);
    if(!n)continue;
    const app=n.app && n.app!=="?" ? n.app : undefined;
    const scope=n.project || app;
    if(scope)scopes.set(scope,(scopes.get(scope)??0)+1);
  }
  return <section className="ia" aria-label={msg("Анализ влияния")}>
    {overview && <div className="ia-scope">
      <strong>{item.type==="module"?msg("Какие входы используют модуль"):msg("Что зависит от таблицы")}</strong>
      {item.type==="module" ? <p>{msg("Atlas ищет пути к контроллерам и провайдерам модуля. Выберите вход, чтобы проверить конкретное изменение.")}</p> :
        allEntries && <p>{msg("Читают или меняют данные")} · <b>{directCount}</b>
          {(!access || access==="publish") && count("publish")>0 && <> · {msg("Могут запустить через очередь или событие")} · <b>{count("publish")}</b></>}
        </p>}
      {!!scopes.size && <><small>{msg("Входы по серверным проектам")} · {entries.size}</small>
        <ul>{[...scopes].map(([name,total])=><li key={name}>{catalog.projects?.includes(name) ?
          <Button variant="outline" aria-pressed={project===name} onClick={()=>change({consumer:project===name?undefined:name,impactEntry:undefined})}>
            {directories.get(name)??name} · {total}
          </Button> : <span>{name} · {total}</span>}</li>)}</ul></>}
      {allEntries && <small>{msg("По одному примеру для каждого вида влияния. Один вход может быть в нескольких группах.")}</small>}
      {item.type==="module" && <Button variant="link" onClick={()=>move({tab:"modules",id:item.id,project:item.project,moduleView:"resources"})}>{msg("Данные и вызовы")}</Button>}
    </div>}
    {overview && index.clients && <ClientCallers {...{index,entries,move}} showOrigins/>}
    {item.type==="table" && <RecordReferences {...{catalog,item,visit}}/>}
    <div className="ia-filters">
      {!!catalog.projects?.length && <label>{msg("Потребители")}<Select label={msg("Проект потребителя")} value={project ?? ""} onChange={e=>change({consumer:e.target.value,impactEntry:undefined})}>
          <option value="">{msg("Все проекты")}</option>
          {catalog.projects.map(id=><option value={id} key={id}>{directories.get(id)??id}</option>)}
        </Select>
      </label>}
      <label className="ia-depth">{msg("Глубина")}<Select label={msg("Глубина поиска")} value={depth} onChange={e=>change({impactDepth:e.target.value,impactEntry:undefined,impactLimit:undefined})}>
          {overview && <option value="all">{msg("Без лимита")}</option>}
          {depths.map(d=><option key={d}>{d}</option>)}
        </Select>
      </label>
      {choices.length>0 && <EntryPicker key={focus?.id??item.id} {...{choices,focus}} pick={impactEntry=>change({impactEntry})}/>}
      {allEntries && page.impactEntry && !focus && <small>{msg("Выбранный вход не найден. Показаны все входы в этой выборке.")}</small>}
      {compare && <div className="ia-compare" role="group" aria-label={msg("Вид влияния")}>
        <Button aria-pressed={!access} onClick={()=>change({})}>{msg("Все")+" "}<b>{count()}</b></Button>
        {kinds.map(k=><Button key={k} aria-pressed={access===k} onClick={()=>change({access:k})}>
          {k==="field" ? msg("Читают поле") : k==="operation" ? msg("Только RPC") : msg("Возможно")} <b>{count(k)}</b>
        </Button>)}
      </div>}
      {!!paths.length && !compare && <Select label={msg("Вид влияния")} value={access ?? ""} onChange={e=>change({access:e.target.value})}>
        <option value="">{msg("Все виды влияния")}</option>
        {kinds.map(k=><option key={k} value={k}>{names[k]}</option>)}
      </Select>}
    </div>
    <div className="ia-counts" aria-live="polite">
      <span>{msg("Входов")+" "}<b>{entries.size}</b>{" "+msg("· Путей")+" "}<b>{filtered.length}</b></span>
      <Button variant="link" aria-label={msg("Скачать Markdown")} onClick={()=>download(result,access)}><Icon name="file" size={14}/>{msg("Скачать Markdown")}</Button>
    </div>
    {!overview && index.clients && <ClientCallers {...{index,entries,move}}/>}
    {result.warnings.includes("incomplete_workspace") && <details className="ia-workspace">
      <summary>{msg("Ограничения всей системы")}</summary><p>{describeGaps(result.gaps)}</p>
    </details>}
    {!!notice.length && <div className="ia-note"><Icon name="warn" size={15}/>
      <span>{notice.map(w=>warnings[w] ?? w).join(" ")}</span></div>}
    {allEntries && result.warnings.includes("cycle") && <small>{warnings.cycle}</small>}
    {!allEntries && (entryProofsOnly || result.warnings.includes("limit")) && <div className="ia-projection">
      <p>{msg("Для каждого найденного входа можно оставить один путь на каждый вид влияния. Глубина и проект учитываются.")}</p>
      <Button variant="outline" aria-pressed={entryProofsOnly} onClick={()=>{
        setLimit(20);move({...page,impactDepth:depth,impactLimit:entryProofsOnly?undefined:"entries"});
      }}>{entryProofsOnly ? msg("Вернуть альтернативные пути") : msg("Показать все найденные входы")}</Button>
      {!entryProofsOnly && cap<1000 && <Button variant="link" onClick={()=>move({...page,impactLimit:"1000"})}>{msg("Расширить до 1 000 путей")}</Button>}
    </div>}
    {item.type==="table" && access!=="publish" && <div className="ia-lookup">
      <Button variant="outline" aria-expanded={verify} onClick={()=>move({...page,field:verify?undefined:"*",fieldRole:undefined,at:undefined})}><Icon name="search"/>{msg("Проверить обращение к таблице")}</Button>
      {verify && <VerifyAccess key={item.id} {...{index,choose,access,project,move}} page={{...page,impactEntry:focus?.id}} table={item.id}/>}
    </div>}
    <div className="ia-tabs" role="group" aria-label={msg("Результат анализа")}>
      <Button aria-pressed={!checks} onClick={()=>move({...page,review:undefined})}>{msg("Пути")}</Button>
      <Button aria-pressed={checks} onClick={()=>move({...page,review:"tests"})}>{msg("Проверки ·")+" "}{review.tests.length+review.checks.length}</Button>
    </div>
    {checks ? <Checks {...{catalog,visit,review}}/> : <>
      {!paths.length && <div className="ia-empty">
        <p>{msg("В пределах поиска пути не найдены. Проверьте внешние вызовы и динамические связи вручную.")}</p>
        {item.type==="module" && <>
          <p>{msg("Для оценки модуля проверьте его обработчики и данные. Отсутствие путей у объявления модуля не исключает зависимостей.")}</p>
        </>}
        {(project || depth!==(overview?"all":"12")) && <Button variant="outline" onClick={()=>change({consumer:undefined,impactDepth:undefined,impactLimit:undefined,impactEntry:undefined})}>{msg("Расширить поиск")}</Button>}
      </div>}
      {visible.map(g=>{
        const rows=shown.filter(p=>p.kind===g.kind && p.source.project===g.project);
        if (!rows.length) return null;
        const direct=rows.filter(p=>g.entries.includes(p.source.id));
        const secondary=direct.length ? rows.filter(p=>!g.entries.includes(p.source.id)) : [];
        return <section className="ia-group" key={g.kind+"/"+g.project} data-kind={g.kind} data-project={g.project}>
          <div className="ia-group-title">
            <span>{names[g.kind]} {g.project && <b className="lib-type">{g.project}</b>}</span>
            <small>{msg("Входов")+" "}{g.entries.length}{" "+msg("· Путей")+" "}{g.count}</small>
          </div>
          {g.kind==="operation" && item.type==="rpc_field" && <p>{msg("Клиент вызывает операцию. Прямого чтения поля в коде не найдено.")}</p>}
          {g.kind==="publish" && item.type==="table" && <p>{msg("Вход планирует задачу или отправляет сообщение. Доставка и выполнение обработчика не проверены.")}</p>}
          {g.kind==="receive" && <p>{msg("Подписка указана в коде или настройках. Доставка не проверена.")}</p>}
          {(direct.length ? direct : rows).map((path,i)=><Proof key={i} {...{path,catalog,visit}}/>)}
          {secondary.length>0 && <details className="ia-extra">
            <summary>{msg("Промежуточные пути ·")+" "}{secondary.length}</summary>
            {secondary.map((path,i)=><Proof key={i} {...{path,catalog,visit}}/>)}
          </details>}
        </section>;
      })}
      {filtered.length>limit && <Button variant="outline" onClick={()=>setLimit(limit+40)}>{msg("Ещё пути")}</Button>}
    </>}
  </section>;
}
