import { Density } from "./density";
import { SourcePreview } from "./source-preview";
import { rankNodes } from "../src/core/search";
import { countByType, inScope } from "../src/core/inventory";
import { rememberCatalog, resultLimit, useCatalogReturn } from "./history";
import { Delivery } from "./delivery";
import { Files, filePage } from "./files";
import { ObjectRisks, QualityWorkspace } from "./quality";
import { InfrastructureWorkspace, infrastructurePage } from "./infrastructure";
import { DataWorkspace } from "./data-workspace";
import { Journey } from "./journey";
import { LinkFacts } from "./link-facts";
import { ArchitectureMap } from "./architecture";
import { severity, kinds, protocols, relations, statuses } from "./labels";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from "react";
import { Impact, testBasis } from "./impact";
import { catalogIndexSteps, type Catalog, type CatalogIndex, type Item, type Relation } from "../src/core/impact";
import type { GraphNodeType, WorkspaceLink } from "../src/core/types";
import type { RequestIndex } from "../src/core/request-flow";
import { Button, Dialog, IconButton, Select } from "./ui";
import { Icon } from "./icon";
import "./catalog.css";

declare global {
  interface Window {
    __ATLAS_CATALOG__?: Catalog;
  }
}
export type Page = {
  tab: string; sort?:string; consumer?:string; impactDepth?:string; review?:string; stage?:string; job?:string; sender?:string; receiver?:string; app?:string; section?:string; mode?:string; from?:string; to?:string; direction?:string; depth?:string; skip?:string; trace?:string; at?:string;
  env?: string; root?: string; group?: string; pick?: string; id?: string; project?: string; type?: string; query?: string; severity?: string; link?: string; line?: string; status?: string; match?: string; impact?: string; access?: string };
type Move = (value: Page, replace?: boolean) => void;
type Choose = (route: string, step: number) => void;
type Props = { customize:()=>void; index: RequestIndex; close: () => void; choose: Choose; page: Page; move: Move };
const tabs = [
  ["home", "Обзор", "list"], ["map", "Карта", "map"], ["path","Путь","path"], ["code", "Компоненты", "call"], ["flows", "Потоки", "handler"],
  ["data", "Данные", "read"], ["infra", "Инфраструктура", "config"], ["quality", "Качество", "check"],
  ["saved", "Избранное", "star"],
] as const;
const groupKinds: Record<string, string[]> = {
  flows: ["route","graphql_operation","unresolved_operation","queue","message_topic","scheduled_job","processor","rpc_contract","rpc_field"],
  data: ["table","column","schema","database","entity","model","constraint","index","migration","materialized_view"],
  infra: ["deployment","container","environment","workflow","environment_variable","container_image","ingress","pipeline_job",
    "build_stage","config","config_map","secret","message_broker","infrastructure_service"],
  quality: ["risk"],
};
const groupByType = new Map(Object.entries(groupKinds).flatMap(([name,types])=>types.map(type=>[type,name] as const)));
function group(item: Item) {
  return groupByType.get(item.type) ?? "code";
}
export function readPage(): Page | undefined {
  const params = new URLSearchParams(location.hash.slice(1));
  const tab = params.get("tab");
  return tab ? { ...Object.fromEntries(params), tab } : undefined;
}
export function pushPage(page: Page | undefined, replace = false) {
  const params = new URLSearchParams();
  if (!replace) rememberCatalog();
  const current = new URLSearchParams(location.hash.slice(1));
  for (const key of ["route","step","handler","edge"]) if (current.has(key)) params.set(key,current.get(key)!);
  if (page) for (const [k,v] of Object.entries(page)) if (v) params.set(k, v);
  const camera = page?.tab==="map" && current.get("tab")==="map" ? window.history.state?.camera : undefined;
  window.history[replace ? "replaceState" : "pushState"]({camera}, "", "#" + params.toString());
}
let loading: Promise<CatalogIndex> | undefined;
let cached: CatalogIndex | undefined;

async function buildIndex(data:Catalog) {
  const start=performance.now();
  let slice=start;
  const steps=catalogIndexSteps(data);
  let part=steps.next();
  while(!part.done){
    if(performance.now()-slice>8){
      await new Promise<void>(resolve=>setTimeout(resolve,0));
      slice=performance.now();
    }
    part=steps.next();
  }
  performance.measure("atlas:index",{start});
  return part.value;
}

function load(revision:string) {
  loading ??= new Promise<CatalogIndex>((accept, reject) => {
    const script = document.createElement("script");
    const start=performance.now();
    const finish=()=>{
      clearTimeout(timer);
      script.onload=script.onerror=null;
      script.remove();
    };
    const fail=()=>{finish();reject(new Error());};
    const timer=setTimeout(fail,15000);
    delete window.__ATLAS_CATALOG__;
    script.src = "./catalog-data.js";
    script.onerror = fail;
    script.onload = () => {
      finish();
      const data=window.__ATLAS_CATALOG__;
      if(!data || data.revision!==revision || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) {
        reject(new Error());
        return;
      }
      performance.measure("atlas:read",{start});
      accept(buildIndex(data));
    };
    document.head.append(script);
  });
  return loading;
}

export function CatalogDialog(props: Props) {
  const {index,page,move,customize,close}=props;
  const density=page.tab==="home" && page.mode==="density";
  const [catalog, setCatalog] = useState(cached);
  const [error, setError] = useState(false);
  const [attempt,retry]=useState(0);
  const input=useRef<HTMLInputElement>(null);
  const submit=useRef<(()=>void)|null>(null);
  const queued=useRef<Page|null>(null);
  useEffect(() => {
    if(catalog)return;
    let active=true;
    load(index.snapshot).then(result=>{
      cached=result;
      if(active)setCatalog(result);
    },()=>{if(active)setError(true);});
    return ()=>{active=false;};
  }, [attempt,index.snapshot,catalog]);
  useEffect(()=>{
    if(catalog && queued.current===page && document.activeElement===input.current)submit.current?.();
    if(catalog || error || queued.current!==page)queued.current=null;
  },[catalog,error,page]);
  return <Dialog className="catalog" title="Обзор системы" close={close}>
    <div className="lib" data-snapshot={catalog?.revision} onKeyDown={e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input.current?.select(); }
    }}>
      <div className="lib-top">
        <strong><Icon name="map" size={20}/>{index.project}</strong>
        <label><Icon name="search"/><input ref={input} type="search" value={page.query ?? ""} aria-label={density?"Поиск по объектам":"Поиск по системе"}
          placeholder={density?"Имя, файл или ID…":"Маршрут, сервис, файл…"}
          onChange={e => density ? move({...page,query:e.target.value,pick:undefined},true)
            : move({ tab:"all", query:e.target.value, project:page.project }, page.tab === "all" && !page.id)}
          onKeyDown={e => {
            if(e.nativeEvent.isComposing)return;
            if(e.key==="Enter" || (density && e.key==="ArrowDown")){
              e.preventDefault();
              if(submit.current)submit.current();
              else if(!error && page.query?.trim())queued.current=page;
            }
            if (e.key === "ArrowDown") { e.preventDefault(); document.querySelector<HTMLButtonElement>(".lib-results button")?.focus(); }
          }}/></label>
        <IconButton name="palette" label="Оформление карты" className="appearance-trigger" aria-haspopup="dialog" onClick={customize}/>
        <IconButton name="close" label="Закрыть обзор" onClick={close}/>
      </div>
      {error ? <div className="lib-pending">
        <div role="alert"><Icon name="warn" size={22}/><strong>Не удалось загрузить каталог этого снимка</strong>
          <p>Проверьте, что все файлы отчёта взяты из одного сканирования.</p></div>
        <Button variant="primary" onClick={()=>{
          loading=undefined;
          setError(false);
          retry(n=>n+1);
          input.current?.focus();
        }}>Загрузить снова</Button>
      </div> : catalog ? <Browser {...props} {...{catalog,input,submit}}/> :
        <div className="lib-pending" role="status">
          <div><Icon name="clock" size={22}/><strong>Загрузка каталога…</strong></div>
          <p>{page.query ? "Покажем результаты, когда каталог будет готов." : "Уже можно ввести запрос в поиск."}</p>
          <div className="lib-placeholder" aria-hidden="true"><i/><i/><i/></div>
        </div>}
    </div>
  </Dialog>;
}

const sessionSaved = new Map<string,{pins:string[]; recent:string[]}>();
function Browser({ index, catalog, choose, page, move, input, submit }: Props & {
  catalog: CatalogIndex; input: RefObject<HTMLInputElement|null>; submit: RefObject<(()=>void)|null>;
}) {
  useCatalogReturn(page);
  const key = "atlas.saved.v1:" + location.pathname.replace(/(index|flow|system)\.html$/, "") + ":" + index.project +
    ":" + (index.workspace?.environment ?? "");
  const [saved, setSaved] = useState<{pins:string[]; recent:string[]}>(() => {
    try {
      const value = JSON.parse(localStorage.getItem(key) ?? "null");
      if (Array.isArray(value?.pins) && Array.isArray(value?.recent)) return value;
    } catch {}
    return sessionSaved.get(key) ?? { pins:[], recent:[] };
  });
  const edit = (change: Partial<typeof saved>) => {
    const next = { ...saved, ...change };
    sessionSaved.set(key, next);
    setSaved(next);
    try { localStorage.setItem(key, JSON.stringify(next)); } catch {}
  };
  const toggle=(id:string)=>edit({pins:saved.pins.includes(id) ? saved.pins.filter(value=>value!==id) : [id,...saved.pins]});
  const density=page.tab==="home" && page.mode==="density";
  const tree=page.tab==="code" && page.mode==="files" && !page.id;
  const quality = page.tab==="quality" && !page.id;
  const diagram = page.tab==="data" && !page.id && !page.type && page.mode!=="list";
  const operations = page.tab==="infra" && !page.type && !page.id && page.mode!=="list";
  const visit = (item: Item, line?: number) => {
    edit({ recent:[item.id, ...saved.recent.filter(id => id !== item.id)].slice(0, 20) });
    if (page.impact && page.type==="rpc_field" && item.type==="rpc_field") {
      move({...page,id:item.id,access:undefined,line:undefined});
      return;
    }
    move({ ...(operations ? {tab:"infra",project:page.project,mode:"list"} : diagram ? {tab:"data",project:page.project,mode:"list"} : tree || quality || density || page.tab === "map" || page.tab === "path" ? {tab:"all"} : page), id:item.id, line:line?.toString(), impact:undefined, consumer:undefined, impactDepth:undefined, review:undefined, access:undefined, job:undefined, sender:undefined, receiver:undefined, stage:undefined });
  };
  const selected = page.id && catalog.nodes.get(page.id);
  const items = useMemo(() => {
    const all=[...catalog.nodes.values()];
    return page.project ? all.filter(n=>n.project===page.project) : all;
  }, [catalog,page.project]);
  const available=useMemo(()=>{
    const sections=new Set<string>();
    for(const item of items) if(item.type!=="project") sections.add(group(item));
    sections.add("home");
    sections.add("saved");
    if (catalog.edges.length || index.workspace?.links.length) {
      sections.add("map");
      sections.add("path");
    }
    return sections;
  },[items,catalog,index]);
  const visible=tabs.filter(([tab])=>available.has(tab) || tab===page.tab);
  const hidden=tabs.filter(([tab])=>!available.has(tab) && tab!==page.tab);
  const applications=useMemo(()=>{
    const apps=new Map<string,string>();
    for (const item of items) if (item.type==="route" || item.type==="graphql_operation") {
      apps.set(item.appId ?? "?",item.app ?? "Приложение неизвестно");
    }
    return [...apps];
  },[items]);
  const search = page.query?.trim() ?? "";
  const bookmarks = page.tab === "saved" ? saved : undefined;
  const list = useMemo(() => {
    if (tree || quality || diagram || operations || page.tab === "home" || page.tab === "map" || page.tab==="path") return [];
    if (bookmarks) {
      return [...new Set([...bookmarks.pins, ...bookmarks.recent])].flatMap(id => catalog.nodes.get(id) ?? []);
    }
    const filtered = page.tab === "all" && !page.app && !page.type && !page.severity ? items : items.filter(n => (page.tab === "all" || group(n) === page.tab) &&
      inScope(n, {appId:page.app}) && (!page.type || page.type === n.type) && (!page.severity || page.severity === n.severity));
    if (!search) return filtered;
    return rankNodes(filtered, search, item => item).map(hit => hit.node);
  }, [catalog, items, search, tree, quality, diagram, operations, page.tab, page.app, page.type, page.severity, bookmarks]);
  const selectedRoute = selected && index.routes.find(r => r.id === selected.id);
  const section = tabs.find(t => t[0] === page.tab);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (page.id) panel.current?.focus({ preventScroll: true });
    if (panel.current) panel.current.scrollTop = 0;
  }, [page.id]);
  const types = useMemo(() => {
    if (tree || quality || diagram || operations || ["map","path","home"].includes(page.tab)) return [];
    const result = new Set<GraphNodeType>();
    for (const n of items) if (page.tab === "all" || group(n) === page.tab) result.add(n.type);
    return [...result].sort();
  },[tree, quality, diagram, operations, page.tab, items]);
  useImperativeHandle(submit,()=>()=> {
    if (density)document.querySelector<HTMLButtonElement>('.density-cell[aria-pressed="true"]')?.focus();
    else if (list[0] && list[0].label !== list[1]?.label) visit(list[0]);
  });
  return <>
    <div className="lib-tabs">{visible.map(([tab,label,icon]) =>
      <Button key={tab} aria-pressed={page.tab === tab} onClick={() => move({tab, project:page.project})}><Icon name={icon}/>{label}</Button>)}
      {!!hidden.length && <Select label="Все разделы" value="" onChange={e=>move({tab:e.target.value,project:page.project})}>
        <option disabled value="">Все разделы</option>
        {tabs.map(([tab,label])=><option key={tab} value={tab}>{label}{available.has(tab)?"":" · нет данных"}</option>)}
      </Select>}
    </div>
    <div className="lib-switch">
      <Select label="Раздел" value={page.tab} onChange={e => move({tab:e.target.value,project:page.project})}>
        {visible.map(([tab,label]) => <option key={tab} value={tab}>{label}</option>)}
        <option value="all">Все объекты</option>
        {!!hidden.length && <optgroup label="Все разделы">{hidden.map(([tab,label])=>
          <option key={tab} value={tab}>{label} · нет данных</option>)}</optgroup>}
      </Select>
      <Button aria-pressed={page.tab === "saved"} onClick={() => move({tab:"saved"})}><Icon name="star"/>Избранное</Button>
    </div>
    {density ? <Density {...{catalog,items,page,move,visit}}/> :
      tree ? <Files {...{catalog,page,move,visit}}/> :
      quality ? <QualityWorkspace {...{catalog,page,move,visit,toggle}} pinned={saved.pins} projects={index.workspace?.projects.map(p=>p.id) ?? []}/> :
      operations ? <InfrastructureWorkspace {...{catalog,page,move,visit}}/> :
      diagram ? <DataWorkspace {...{catalog,page,move,visit}}/> :
      page.tab==="path" ? <Journey {...{catalog,index,page,move,visit}}/> :
      page.tab === "map" ? <ArchitectureMap {...{index,catalog,page,move,choose,visit}}/> :
    <div className={"lib-body" + (page.id ? " with-detail" : "")}>
      <div className="lib-content" key={page.tab + page.project + page.type + search}>
        <div className="lib-caption">
          <h2>{section?.[1] ?? "Результаты"}</h2>
          {page.tab==="home" && items.length>0 && <Button className="lib-density-open" variant="outline" onClick={()=>move({tab:"home",mode:"density",project:page.project})}>
            <Icon name="grid"/>Связи объектов</Button>}
          {page.tab==="code" && <Button variant="outline" onClick={()=>move({tab:"code",mode:"files",project:page.project})}><Icon name="folder"/>Дерево файлов</Button>}
          {page.tab==="flows" && !page.id && <Button variant="outline" onClick={()=>move({tab:"infra",mode:"schedules",project:page.project})}><Icon name="clock"/>Расписания</Button>}
          {page.tab==="infra" && !page.id && <Button variant="outline" onClick={()=>move({tab:"infra",project:page.project})}><Icon name="config"/>Обзор инфраструктуры</Button>}
          {page.tab==="data" && !page.id && <Button variant="outline" onClick={()=>move({tab:"data",project:page.project})}><Icon name="read"/>Схема БД</Button>}
          {index.workspace && <Select label="Проект" value={page.project ?? ""} onChange={e => move({ tab:page.tab, mode:page.mode, type:page.type, project:e.target.value })}>
            <option value="">Все проекты</option>
            {index.workspace.projects.map(p => <option key={p.id} value={p.id}>{p.id}</option>)}
          </Select>}
          {(page.tab==="home" || page.tab==="flows") && (applications.length>1 || page.app) &&
            <Select label="Приложение для HTTP и GraphQL" value={page.app ?? ""} onChange={e=>move({...page,app:e.target.value,id:undefined})}>
              <option value="">HTTP и GraphQL · все приложения</option>
              {applications.map(([id,label])=><option key={id} value={id}>{label}</option>)}
            </Select>}
          {page.tab !== "home" && page.tab !== "saved" && page.tab !== "quality" &&
            <Select label="Тип объекта" value={page.type ?? ""} onChange={e => move({...page,type:e.target.value,id:undefined})}>
              <option value="">Все типы</option>{types.map(t => <option key={t} value={t}>{kinds[t] ?? t}</option>)}
            </Select>}
          {page.tab === "quality" && <Select label="Важность" value={page.severity ?? ""} onChange={e => move({...page, severity:e.target.value,id:undefined})}>
            <option value="">Любая важность</option>{Object.entries(severity).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
          </Select>}
        </div>
        {page.tab === "home" ? <Overview {...{ index, items, page, move, choose, visit, catalog }}/> :
          <>
            {page.tab === "saved" && <div className="lib-caption"><p>Закладки и недавние объекты</p>
              <Button variant="link" onClick={() => edit({pins:[],recent:[]})}>Очистить</Button></div>}
            {!list.length && (page.query || page.type || page.severity || page.project || page.app) &&
              <Button variant="link" onClick={() => move({tab:page.tab})}>Сбросить фильтры</Button>}
            <Results key={page.severity} items={list} visit={visit} selected={page.id} pins={saved.pins}/>
          </>}
      </div>
      {page.id && <div className="lib-detail" ref={panel} tabIndex={-1} role="region" aria-label={selected ? "Карточка · " + selected.label : "Объект отсутствует"}>
        <div className="lib-caption"><Button variant="link" onClick={() => {
            move({...page,mode:page.tab==="data"?"list":page.mode,id:undefined, line:undefined, impact:undefined, consumer:undefined, impactDepth:undefined, review:undefined, access:undefined});
            requestAnimationFrame(()=>{
              const item=document.querySelector<HTMLButtonElement>('.lib-results [data-id="'+CSS.escape(page.id!)+'"]');
              (item ?? input.current)?.focus();
            });
          }}><Icon name="left"/>К списку</Button>
          {selected && <Button variant="outline" aria-pressed={saved.pins.includes(page.id)} onClick={() =>
            toggle(selected.id)}>
            <Icon name="star"/>{saved.pins.includes(page.id) ? "Сохранено" : "В избранное"}</Button>}</div>
        {selected ? <Details key={selected.id} item={selected} code={index.methods[selected.id]?.code} {...{visit, catalog, page, move}} open={selectedRoute ? () => choose(selected.id, 0) : undefined}/>
          : <p>Объект отсутствует в этом снимке. Выберите другой результат.</p>}
      </div>}
    </div>}
  </>;
}

function Results({ items, visit, selected, pins }: { items: Item[]; visit: (n: Item) => void; selected?: string; pins: string[] }) {
  const [limit, setLimit] = useState(resultLimit);
  return <div className="lib-results" data-limit={limit} onKeyDown={e => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const button = e.target as HTMLButtonElement;
    const next = e.key === "ArrowDown" ? button.nextElementSibling : button.previousElementSibling;
    if (next instanceof HTMLButtonElement) next.focus();
    else document.querySelector<HTMLInputElement>(".lib-top input")?.focus();
  }}>
    <p role="status">{items.length ? "Найдено " + items.length : "Здесь пока нет объектов. Попробуйте другой фильтр."}</p>
    {items.slice(0,limit).map(n => <Button key={n.id} data-id={n.id} aria-pressed={n.id === selected} onClick={() => visit(n)}>
      <span className={"lib-type " + (n.severity ?? "")}>{n.severity ? severity[n.severity] : kinds[n.type] ?? n.type}</span>
      <span><strong>{n.label}</strong><small>{[n.app,n.file,n.line && "L" + n.line].filter(Boolean).join(" · ")}</small></span>
      <Icon name={pins.includes(n.id) ? "star" : "right"}/></Button>)}
    {items.length > limit && <Button variant="link" onClick={() => setLimit(limit + 50)}>Ещё {Math.min(items.length - limit,50)}</Button>}
  </div>;
}

type Visit = (item: Item, line?: number) => void;
function Overview({ index, items, page, move, visit, choose, catalog }: {
  index: RequestIndex; items: Item[]; page: Page; move: Move; visit: Visit; choose: Choose; catalog: CatalogIndex;
}) {
  const workspace = index.workspace;
  const projects = workspace?.projects.filter(p => !page.project || p.id === page.project) ?? [];
  const scoped = workspace?.links.filter(l => !page.project || [l.source,l.destination].includes(page.project)) ?? [];
  const needle = page.match?.trim().toLowerCase();
  const links = scoped.filter(l => (!page.status || l.status === page.status) &&
    (!needle || [l.operation, l.source, l.destination, l.client, l.channel?.group, l.channel?.cluster, l.site.file, l.server?.file].some(s => s?.toLowerCase().includes(needle))));
  const packages = workspace?.packages?.filter(p => !page.project || [p.consumer,p.provider].includes(page.project)) ?? [];
  const scopedItems = useMemo(() => page.app ? items.filter(n => inScope(n, {appId:page.app})) : items, [items,page.app]);
  const counts = useMemo(() => countByType(scopedItems), [scopedItems]);
  const groupCount = (type: GraphNodeType) => counts[type] ?? 0;
  const metrics = [
    ["flows","route","HTTP","handler"], ["flows","graphql_operation","GraphQL","call"],
    ["data","table","Таблицы","read"], ["quality","risk","Риски","check"],
  ] as const;
  const routes = scopedItems.filter(n => n.type === "route" || n.type === "graphql_operation");
  const examples = [...routes.filter(n => n.label.startsWith("POST ")), ...routes.filter(n => !n.label.startsWith("POST "))].slice(0,5);
  const detail = links.find(l => l.id === page.link) ?? links.find(l => l.protocol === "grpc") ?? links[0];
  return <>
    {!workspace && (!groupCount("file") || !catalog.stacks?.length) && <div className="lib-scope" role="status">
      <Icon name="file"/><div>{!groupCount("file") ? <><strong>Файлов для анализа нет</strong>
        Проверьте корневую папку и исключения, затем повторите сканирование.</> :
        <><strong>NestJS не обнаружен</strong>Анализ маршрутов ограничен. Откройте файлы и доступные ресурсы проекта.</>}</div>
      {!!groupCount("file") && <Button variant="outline" onClick={()=>move({tab:"code",type:"file"})}>К файлам</Button>}
    </div>}
    {page.app && <p className="lib-scope-note">Приложение выбрано для HTTP и GraphQL. Остальные показатели относятся ко всему проекту.</p>}
    <div className="lib-stats">{metrics.map(([tab,type,label,icon]) => <Button key={type}
      disabled={!groupCount(type)} onClick={() => move({tab,type:type==="table"?undefined:type,project:page.project,app:tab==="flows"?page.app:undefined})}>
      <span><Icon name={icon}/>{label}</span><b>{groupCount(type).toLocaleString("ru")}</b></Button>)}</div>
    {workspace && <div className="lib-meta">
      <span>{workspace.environment} · {workspace.revision.slice(0,10)}</span>
      <span>Доступно проектов {projects.filter(p => p.available).length} из {projects.length}</span></div>}
    {!!workspace?.unmatchedRuntime?.length && <p className="lib-scope-note" role="status">
      Связи без однозначного соответствия · {workspace.unmatchedRuntime.length}. Подробности в отчёте, раздел Unassigned observations.</p>}
    {workspace?.issues.filter(i=>i.startsWith("outbox_writer ")).map(issue=><p className="lib-scope-note" key={issue}>
      Не удалось подтвердить место записи в outbox · {issue.slice(14)}</p>)}
    <div className="lib-overview">
      <section>
        {workspace ? <>
          <h3>Связи сервисов <small>{links.length === scoped.length ? links.length : links.length + " из " + scoped.length}</small>
            <Button variant="link" onClick={() => move({tab:"map", project:page.project, pick:detail?.id})}><Icon name="map"/>На карте</Button></h3>
          {(scoped.length > 6 || scoped.some(l => l.status !== "linked")) && <div className="lib-link-filter">
            <label><Icon name="search"/><input type="search" placeholder="Метод, клиент или файл" aria-label="Поиск связи"
              value={page.match ?? ""} onChange={e => move({...page,link:undefined,match:e.target.value},!!page.match)}/></label>
            <Select label="Статус связи" value={page.status ?? ""} onChange={e => move({...page,link:undefined,status:e.target.value})}>
              <option value="">Все статусы</option>
              {[...new Set(scoped.map(l => l.status))].map(status => <option key={status} value={status}>
                {statuses[status]} · {scoped.filter(l => l.status === status).length}</option>)}
            </Select></div>}
          {!!detail && <Network {...{ detail, links, catalog, choose, visit }} select={link => move({...page,link})}
            workspaceLinks={workspace.links} follow={link=>move({tab:"home",link})}/>}
          {!detail && !!scoped.length && <Button variant="link" onClick={() => move({tab:"home",project:page.project})}>
            Совпадений нет · Сбросить фильтры</Button>}
          {!scoped.length && <p className="lib-empty">Подтверждённых переходов пока нет. Проверьте привязки клиентов в файле состава.</p>}
        </> : <>
          <h3>Точки входа <small>{routes.length}</small></h3>
          {examples.map(item => <Button className="lib-row" key={item.id} onClick={() => choose(item.id, 0)}>
            <Icon name="play"/><span>{item.label}<small>{item.app ?? item.file}</small></span><Icon name="right"/></Button>)}
          {!examples.length && <p>Маршруты не найдены. Проверьте события, методы или файлы.</p>}
          <Button variant="link" onClick={() => move({tab:"flows",app:page.app})}>Открыть все потоки <Icon name="right"/></Button>
        </>}
      </section>
      <div>
        {!!packages.length && <section>
          <h3>Версии контрактов</h3>
          {packages.map(p => <Button className="lib-row" key={p.consumer + "/" + p.provider}
            onClick={() => move(p.candidates ? { tab:"flows", project:p.consumer, type:p.resolved ? "route" : "unresolved_operation" }
              : {tab:"flows",project:p.provider,type:"rpc_contract"})}>
            <Icon name={p.status === "match" ? "check" : "file"}/>
            <span>{p.consumer} → {p.provider}
              <small>{p.status==="conflict" && p.packageVersion ? "Конфликт версий зависимости" : ({match:"Совпадают",mismatch:"Версии различаются",conflict:"Конфликт package.json и lock-файла",unknown:"Версия не подтверждена"})[p.status]}</small>
              <small>Запрошено {p.requested} · lock {p.installed ?? "—"} · исходники {p.version}</small>
              {p.packageVersion && <small>Установлено · {p.packageVersion}</small>}
              {!!p.candidates && <small>Подтверждено адресов {p.resolved} из {p.candidates}</small>}
            </span><Icon name="right"/></Button>)}
        </section>}
        {workspace && <section>
          <h3>Состав системы</h3>
          {projects.map(p => <Button key={p.id} className="lib-row" onClick={() => move({ tab:"code",project:p.id })}>
            <Icon name={p.role === "contracts" ? "file" : "handler"}/>
            <span>{p.id}<small>{p.available ? [p.version && "v"+p.version, "Файлов " + p.files, p.commit && "Git "+p.commit.slice(0,7), p.revision && "Снимок "+p.revision.slice(0,7)].filter(Boolean).join(" · ") : "Недоступен"}</small></span>
            <Icon name="right"/></Button>)}
        </section>}
        <section><h3>Риски по важности</h3>
          {Object.entries(severity).map(([level,label]) =>
            <Button className="lib-row" key={level} onClick={() => move({tab:"quality",severity:level,project:page.project})}>
              <span className={"lib-type " + level}>{label}</span><b>{items.filter(n => n.type==="risk" && n.severity === level).length}</b><Icon name="right"/>
            </Button>)}
        </section>
        {!workspace && <section><h3>Снимок проекта</h3>
          <div className="lib-counts">{(["file","module","service"] as const).map(type=>
            <Button key={type} disabled={!groupCount(type)} onClick={()=>move({tab:"code",type})}>
              {({file:"Файлы",module:"Модули",service:"Сервисы"} as Record<string,string>)[type]} · {groupCount(type)}
            </Button>)}</div>
          <small>{new Date(index.snapshot).toLocaleString("ru")}</small></section>}
      </div>
    </div>
  </>;
}

function Network({ detail, links, select, catalog, choose, visit, workspaceLinks, follow }: {
  workspaceLinks:WorkspaceLink[]; follow:(link:string)=>void;
  detail: WorkspaceLink; links: WorkspaceLink[]; select: (link: string) => void;
  catalog: CatalogIndex; choose: Choose; visit: Visit;
}) {
  const [limit, setLimit] = useState(12);
  const card = useRef<HTMLDivElement>(null);
  const jump = (id?: string) => {
    const item = id && catalog.nodes.get(id);
    if (item) visit(item, id === detail.caller ? detail.site.startLine : id === detail.handler ? detail.server?.startLine : undefined);
  };
  return <>
    <div className="lib-wire" tabIndex={-1} ref={card}>
      <Button onClick={() => jump(detail.caller)}><Icon name="call"/>{detail.source}<small>{detail.outbox?"Запись":"Клиент"}</small></Button>
      <div><span>{protocols[detail.protocol]}</span><i className={detail.status}/></div>
      <Button disabled={!detail.handler} onClick={() => jump(detail.handler)}><Icon name="handler"/>
        {detail.destination ?? "Неизвестно"}<small>{detail.outbox?"Отправитель":detail.destination ? "Получатель" : "Назначение"}</small></Button>
    </div>
    <LinkFacts {...{detail,catalog,visit,choose}}/>
    {!!detail.outbox?.groups.length && <div className="lib-candidates">
      <h3>Группы подписчиков</h3>
      {workspaceLinks.filter(l=>detail.outbox?.groups.includes(l.id)).map(l=>
        <Button key={l.id} variant="outline" onClick={()=>{follow(l.id);card.current?.focus();card.current?.scrollIntoView({block:"start"});}}>
          <Icon name="publish"/><span>{l.channel?.group} · {l.destination}<small>Реплик · {l.channel?.replicas ?? "?"} · {statuses[l.status]}</small></span><Icon name="right"/>
        </Button>)}
    </div>}
    <div className="lib-edges">{links.slice(0,limit).map(l => <Button className="lib-row" key={l.id}
      aria-pressed={l.id === detail.id} onClick={() => {
        select(l.id);
        card.current?.focus({preventScroll:true});
        card.current?.scrollIntoView({block:"start"});
      }}>
      <span className="lib-type">{protocols[l.protocol]}</span>
      <span>{l.operation}{l.channel && " · " + l.channel.group}<small>{l.source} → {l.destination ?? "неизвестно"} · {statuses[l.status]}</small></span>
      <Icon name="right"/></Button>)}
      {links.length > limit && <Button variant="link" onClick={() => setLimit(limit + 20)}>Показать ещё</Button>}</div>
  </>;
}

function Details({ item, visit, catalog, open, page, move, code }: { code?:string; page:Page; move:Move; item: Item; visit: Visit; catalog: CatalogIndex; open?: () => void }) {
  const view = page.impact ? "impact" : "connections";
  const setView = (next:string) => move({...page,impact:next === "impact" ? "1" : undefined,access:undefined});
  const [limit, setLimit] = useState(20);
  const group = (title:string, edges:Relation[], direction:"to"|"from") => edges.length ? <section>
    <h3>{title} <small>{edges.length}</small></h3>
    {edges.slice(0,limit).map(edge => {
      const other = catalog.nodes.get(edge[direction]);
      return other && <Button key={edge.id} className="lib-row" onClick={() => visit(other)}>
        <span>{other.label}<small>{[edge.testSites?.map(s=>testBasis[s.basis]+(s.line ? " L"+s.line : "")).join(", ") ?? relations[edge.type] ?? edge.type,edge.detail,edge.lines?.map(l => "L" + l).join(", "),other.project].filter(Boolean).join(" · ")}</small></span><Icon name="right"/>
      </Button>;
    })}
    {edges.length > limit && <Button variant="link" onClick={() => setLimit(limit + 40)}>Ещё связи</Button>}
  </section> : null;
  const incoming = catalog.incoming.get(item.id) ?? [];
  const outgoing = catalog.outgoing.get(item.id) ?? [];
  const parentTable = item.type==="table" ? item.id : item.type==="column" ? incoming.find(e=>e.type==="has_column")?.from :
    item.type==="index" ? outgoing.find(e=>e.type==="indexes")?.to :
    item.type==="constraint" ? incoming.find(e=>e.type==="contains")?.from : undefined;
  const facts=item.storage;
  return <>
    <span className="lib-type">{kinds[item.type] ?? item.type}</span>
    <h2>{item.label}</h2>
    {item.file && !item.schema && <p>{item.file}{item.line && " · L" + item.line}</p>}
    {item.schema && <p className="ia-schema">{[item.file && item.file+" · L"+item.line,item.schema.version && "Версия "+item.schema.version,
      item.schema.output && "Ответ "+item.schema.output,item.schema.tag && "Поле #"+item.schema.tag,
      item.type==="rpc_field" && item.detail].filter(Boolean).join(" · ")}</p>}
    {view==="connections" && <>
    {item.type === "method" && <SourcePreview key={page.line} item={item} line={page.line} revision={catalog.revision}
      file={item.project ? catalog.previewFiles?.[item.project] : undefined} code={code}/>}
    <div className="lib-explore">
      {["file","folder","project"].includes(item.type) && <Button variant="link" onClick={()=>move(filePage(catalog,item))}><Icon name="folder"/>Дерево файлов</Button>}
      {item.ops && <Button variant="link" onClick={()=>move(infrastructurePage(item))}><Icon name={item.type==="scheduled_job"?"clock":"config"}/>{item.type==="scheduled_job"?"Действия задачи":"В инфраструктуре"}</Button>}
      {item.migration && <Button variant="link" onClick={()=>move({tab:"data",mode:"migrations",pick:item.id,project:item.project})}><Icon name="history"/>Операции миграции</Button>}
      {item.clickhouse && <Button variant="link" onClick={()=>move({tab:"data",mode:"clickhouse",pick:item.id,project:item.project})}><Icon name="bars"/>Параметры ClickHouse</Button>}
      {parentTable && <Button variant="link" onClick={()=>move({tab:"data",root:parentTable,project:page.project})}><Icon name="read"/>Схема БД</Button>}
      <Button variant="link" onClick={() => move({tab:"map",root:item.id})}><Icon name="map"/>На карте</Button>
      <Button variant="link" onClick={() => move({tab:"path",from:item.id})}><Icon name="path"/>Путь отсюда</Button>
      <Button variant="link" onClick={() => move({tab:"path",from:item.id,trace:"1"})}><Icon name="handler"/>Трассировка</Button>
    </div>
    {item.type==="column" && facts && <>
      <p>{[facts.name,facts.type,facts.primary && "PK",facts.unique && "UNIQUE",
        facts.primary || facts.nullable===false?"NOT NULL":facts.nullable?"NULL":undefined].filter(Boolean).join(" · ")}</p>
      {facts.property && facts.property!==facts.name && <small>В модели · {facts.property}</small>}
    </>}
    {(item.type==="queue" || item.type==="message_topic" || item.cqrs) && <Delivery {...{item,catalog,page,move,visit}}/>}
    <ObjectRisks {...{item,catalog,move}}/>
    <code className="lib-id">{item.id}</code>
    {item.description && <p>{item.description}</p>}
    {item.detail && !item.schema && <p>{item.type === "method" ? "Возвращает " : ""}{item.detail}</p>}
    {open && <Button variant="primary" onClick={open}><Icon name="play"/>Открыть путь</Button>}
    </>}
    <div className="switch">
      <Button aria-pressed={view === "connections"} onClick={() => setView("connections")}>Связи</Button>
      <Button aria-pressed={view === "impact"} onClick={() => setView("impact")}>Что затронет</Button>
    </div>
    {view==="impact" ? <Impact {...{catalog,item,page,move,visit}}/> : <>
      {item.type==="test" && <p>Статические связи. Данных о запуске и покрытии нет.</p>}
      {item.type==="rpc_contract" && <section className="ia-fields">
        <h3>Поля ответа</h3>
        {outgoing.some(e=>catalog.nodes.get(e.to)?.type==="rpc_field") ?
          outgoing.map(e=>{
            const field=catalog.nodes.get(e.to);
            if (field?.type!=="rpc_field") return null;
            return <Button key={e.id} className="lib-row" onClick={()=>move({tab:"flows",type:"rpc_field",project:field.project,id:field.id,impact:"1"})}>
              <Icon name="path"/><span>{field.label}<small>Что затронет · {field.detail}</small></span><Icon name="right"/>
            </Button>;
          }) : <p>Нет доступных полей для анализа. Проверьте объявление ответа в схеме.</p>}
      </section>}
      {item.type==="module" ? <>
        {group("Зависимости модуля",outgoing.filter(e=>e.type==="imports"),"to")}
        {group("Состав и экспорт",outgoing.filter(e=>e.type!=="imports"),"to")}
        {group("Кто импортирует модуль",incoming.filter(e=>e.type==="imports"),"from")}
        {group("Другие входящие связи",incoming.filter(e=>e.type!=="imports"),"from")}
      </> : <>{group("Исходящие",item.type==="rpc_contract" ? outgoing.filter(e=>catalog.nodes.get(e.to)?.type!=="rpc_field") : outgoing,"to")}{group("Входящие",incoming,"from")}</>}
      {!incoming.length && !outgoing.length && <p>Связи в этом снимке не найдены.</p>}
    </>}
  </>;
}
