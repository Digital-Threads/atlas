import { scheduleSummary } from "../src/core/infrastructure";
import { ScanScope } from "./scan-scope";
import { SearchHelp,searchTerms } from "./search-help";
import { Clients, SearchClients } from "./clients";
import { StartHere } from "./start-here";
import { ModuleEntries, ModuleList, moduleMatch, moduleHint, moduleOverview } from "./module-entries";
import { LanguageButton } from "./language";
import { msg, locale } from "./i18n";
import { callSite, serviceTitle, involvesProject } from "./topology";
import { RequestPreview } from "./request-preview";
import { LinkSetup } from "./link-setup";
import { MessageMatches, ProjectLinks } from "./project-map";
import { Density } from "./density";
import { stepFragment } from "./step-link";
import { CodeSearch } from "./code-search";
import { SourcePreview } from "./source-preview";
import { address, cleanSearch, findItems } from "./find";
import { countByType, isOperation, inScope } from "../src/core/inventory";
import { keepRecentOrder, listHistory, recentOrder, rememberCatalog, useCatalogReturn, readTrail, trailState, returnToOrigin, type Origin } from "./history";
import { CatalogList, Results, listPage, itemLocation } from "./catalog-list";
import { Delivery } from "./delivery";
import { Files, filePage } from "./files";
import { ObjectRisks, QualityWorkspace, riskTitle, cycleStep } from "./quality";
import { caption } from "./infrastructure-details";
import { InfrastructureWorkspace, infrastructurePage } from "./infrastructure";
import { DataWorkspace } from "./data-workspace";
import { Journey } from "./journey";
import { LinkFacts } from "./link-facts";
import { ArchitectureMap } from "./architecture";
import { declaredModule, severity, kinds, protocols, relations, statuses } from "./labels";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from "react";
import { Impact, testBasis } from "./impact";
import { catalogEdgeId } from "../src/core/catalog-id";
import { catalogIndexSteps, type Catalog, type CatalogIndex, type Item, type Relation } from "../src/core/impact";
import type { GraphNodeType, WorkspaceLink } from "../src/core/types";
import { requestEntry, type RequestIndex } from "../src/core/request-flow";
import { Button, Dialog, IconButton, SearchField, Select, useCompactSearch } from "./ui";
import { Icon } from "./icon";
import "./catalog.css";

declare global {
  interface Window {
    __ATLAS_CATALOG__?: Catalog;
  }
}
export type Page = {
  tab: string; resource?:string; moduleView?:string; entryQuery?:string; entryType?:string; sample?:string; sort?:string; consumer?:string; impactEntry?:string; impactDepth?:string; impactLimit?:string; review?:string; stage?:string; job?:string; sender?:string; receiver?:string; app?:string; section?:string; mode?:string; from?:string; to?:string; direction?:string; depth?:string; skip?:string; trace?:string; at?:string;
  env?: string; root?: string; group?: string; pick?: string; id?: string; project?: string; type?: string; query?: string; severity?: string; link?: string; line?: string; status?: string; match?: string; impact?: string; access?: string; field?:string; fieldRole?:string };
export type Move = (value: Page, replace?: boolean, origin?: Origin) => void;
export type Choose = (route: string, step: number, module?:Item, handler?:string, via?:number[]) => void;
type Props = { customize:()=>void; index: RequestIndex; close?: () => void; search?: () => void; choose: Choose; page: Page; move: Move };
const tabs = [
  ["home", msg("Обзор"), "list"], ["modules",msg("Модули"),"box"], ["flows",msg("API и события"),"handler"],
  ["code",msg("Исходники"),"call"], ["data",msg("Данные"),"read"], ["map",msg("Карта"),"map"],
  ["path",msg("Путь А–Б"),"path"], ["infra",msg("Инфраструктура"),"config"], ["quality",msg("Качество"),"check"],
  ["saved", msg("Избранное"), "star"],
] as const;
const groupKinds: Record<string, string[]> = {
  modules: ["module"],
  flows: ["route","graphql_operation","unresolved_operation","queue","message_topic","scheduled_job","processor","rpc_contract","rpc_field"],
  data: ["table","column","schema","database","entity","model","constraint","index","migration","materialized_view"],
  infra: ["deployment","container","environment","workflow","environment_variable","container_image","ingress","pipeline_job",
    "build_stage","config","config_map","secret","message_broker","infrastructure_service"],
  quality: ["risk"],
};
const entryTypes=new Set<GraphNodeType>(["controller","service","use_case","repository"]);
const groupByType = new Map(Object.entries(groupKinds).flatMap(([name,types])=>types.map(type=>[type,name] as const)));
function group(item: Item) {
  if(item.type==="module" && !declaredModule(item)) return "code";
  return groupByType.get(item.type) ?? "code";
}
export function readPage(): Page | undefined {
  const params = new URLSearchParams(location.hash.slice(1));
  const tab = params.get("tab");
  // Retain bookmarked links from the former module filter in the code catalog.
  if (tab==="code" && params.get("type")==="module") return {...Object.fromEntries(params),tab:"modules",type:undefined};
  return tab && (tab==="all" || tabs.some(([name])=>name===tab)) ? { ...Object.fromEntries(params), tab } : undefined;
}
export function pushPage(page: Page | undefined, replace = false, origin?:Origin) {
  const params = new URLSearchParams();
  if (!replace) rememberCatalog();
  const current = new URLSearchParams(location.hash.slice(1));
  for (const key of ["route","step","handler","edge","via","effect","zoom","axis","view"]) if (current.has(key)) params.set(key,current.get(key)!);
  if (page) for (const [k,v] of Object.entries(page)) if (v) params.set(k, v);
  const camera = page?.tab==="map" && current.get("tab")==="map" ? window.history.state?.camera : undefined;
  const sameSection=!!page && page.tab===current.get("tab");
  const keep=sameSection && (readTrail()?.inspect ? !!page.id && !!(page.pick || page.link) : !!(page.root || page.from || page.id || page.pick || page.mode));
  const trail=trailState(origin,keep,replace);
  window.history[replace ? "replaceState" : "pushState"]({trail,camera,batch:window.history.state?.batch,...listHistory(current,params)}, "", "#" + params.toString());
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

function decodeBase64(encoded:string) {
  const binary=atob(encoded);
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
  return bytes;
}

// A script element works offline under file:// and the viewer's local CSP.
// Only load one representation. Old exports and browsers without gzip support
// use the original file, as do incomplete or mismatched compact copies.
async function readCatalog(revision:string,packed:boolean) {
  const encoded=await new Promise<string|undefined>((accept,reject)=>{
    const script:HTMLScriptElement & {packed?:string}=document.createElement("script");
    const finish=()=>{
      clearTimeout(timer);
      script.onload=script.onerror=null;
      script.remove();
    };
    const fail=()=>{finish();reject(new Error());};
    const timer=setTimeout(fail,15000);
    delete window.__ATLAS_CATALOG__;
    script.src=packed ? "./catalog-fast.js" : "./catalog-data.js";
    script.onerror=fail;
    script.onload=()=>{finish();accept(script.packed);};
    document.head.append(script);
  });
  let data=window.__ATLAS_CATALOG__;
  if(packed) {
    if(!encoded) throw new Error();
    const native=(Uint8Array as typeof Uint8Array & {fromBase64?:(text:string)=>Uint8Array<ArrayBuffer>}).fromBase64;
    const bytes=native ? native(encoded) : decodeBase64(encoded);
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const decoded=await new Response(stream).json();
    if (decoded?.indexedEndpoints) {
      // Expand indices against the exact same snapshot before exposing any data.
      const {nodes,edges}=decoded;
      if (!Array.isArray(nodes) || !Array.isArray(edges) || decoded.revision!==revision) throw new Error();
      const baseId=catalogEdgeId(nodes);
      for (const edge of edges) {
        if (edge.id===0 || edge.id===1) {
          if (!Number.isInteger(edge.from) || !Number.isInteger(edge.to)) throw new Error();
          const base=baseId(edge.from,edge.to,edge.type);
          if (!base) throw new Error();
          edge.id=edge.id===0 ? base : base+edge.type;
        }
        if (typeof edge.id!=="string") throw new Error();
        if (typeof edge.from==="number") edge.from=nodes[edge.from].id;
        if (typeof edge.to==="number") edge.to=nodes[edge.to].id;
        if (typeof edge.from!=="string" || typeof edge.to!=="string") throw new Error();
      }
      delete decoded.indexedEndpoints;
    }
    data=decoded;
  }
  if(!data || data.revision!==revision || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) throw new Error();
  return data;
}

async function loadIndex(revision:string) {
  const start=performance.now();
  const packed=document.body.hasAttribute("data-fast-catalog") && typeof DecompressionStream!=="undefined";
  const data=packed ? await readCatalog(revision,true).catch(()=>readCatalog(revision,false)) :
    await readCatalog(revision,false);
  window.__ATLAS_CATALOG__=data;
  performance.measure("atlas:read",{start});
  return buildIndex(data);
}

function load(revision:string) {
  return loading ??=loadIndex(revision);
}

export function CatalogDialog(props: Props) {
  const {index,page,move,customize,close}=props;
  const shortSearch=useCompactSearch();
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
  useEffect(()=>{
    if (close) return;
    function keys(e:KeyboardEvent) {
      if (e.defaultPrevented || document.querySelector("dialog[open]")) return;
      if ((e.metaKey || e.ctrlKey) && e.code === "KeyK") {
        e.preventDefault();input.current?.focus();input.current?.select();
      }
    }
    document.addEventListener("keydown", keys);
    return ()=>document.removeEventListener("keydown", keys);
  },[close]);
  const content = <div className="lib" data-snapshot={catalog?.revision} onKeyDown={e => {
      if ((e.metaKey || e.ctrlKey) && e.code === "KeyK") { e.preventDefault(); input.current?.focus();input.current?.select(); }
    }}>
      <div className="lib-top">
        <Button className="catalog-brand" aria-label={msg("На главную")} onClick={()=>move({tab:"home"})}>
          <svg width="27" height="27" viewBox="0 0 30 30" aria-hidden="true">
            <path fill="var(--brand)" d="M2 26 14 3h4l-4 10-6 13z"/><path fill="currentColor" d="m18 8 10 18h-6l-2-4H11l3-5h4l-3-4z"/>
          </svg><span>Atlas</span>
        </Button>
        <strong title={index.project}>{index.project}</strong>
        <SearchField input={input} value={page.tab==="all" || density?page.query ?? "":""} shortcut
          label={density?msg("Поиск по объектам"):msg("Поиск по системе")}
          placeholder={shortSearch ? msg("Поиск") : density ? msg("Имя, файл или ID") : msg("Модуль, адрес запроса, таблица или класс")}
          onPaste={e=>{
            const fragment=stepFragment(e.clipboardData.getData("text/plain").trim());
            if(!fragment)return;
            e.preventDefault();
            rememberCatalog();
            location.hash=fragment;
          }}
          change={query => density ? move({...page,query,pick:undefined},true)
            : move({tab:"all",query:cleanSearch(query),mode:query && page.mode==="source"?"source":undefined,project:page.project}, page.tab === "all" && !page.id)}
          onKeyDown={e => {
            if(e.nativeEvent.isComposing)return;
            if(e.key==="Enter" || (density && e.key==="ArrowDown")){
              e.preventDefault();
              if(submit.current)submit.current();
              else if(!error && page.query?.trim())queued.current=page;
            }
            if (e.key === "ArrowDown") { e.preventDefault(); document.querySelector<HTMLButtonElement>(".lib-results button")?.focus(); }
          }}/>
        <LanguageButton/>
        <IconButton name="palette" label={msg("Оформление карты")} className="appearance-trigger" aria-haspopup="dialog" onClick={customize}/>
        {close && <Button className="to-request" aria-label={msg("Закрыть обзор")} title={msg("К выбранному запросу")} onClick={close}>
          <Icon name="back"/><span>{msg("К запросу")}</span>
        </Button>}
      </div>
      {error ? <div className="lib-pending">
        <div role="alert"><Icon name="warn" size={22}/><strong>{msg("Не удалось загрузить каталог этого снимка")}</strong>
          <p>{msg("Проверьте, что все файлы отчёта взяты из одного сканирования.")}</p></div>
        <Button variant="primary" onClick={()=>{
          loading=undefined;
          setError(false);
          retry(n=>n+1);
          input.current?.focus();
        }}>{msg("Загрузить снова")}</Button>
      </div> : catalog ? <Browser {...props} {...{catalog,input,submit}}/> :
        <div className="lib-pending" role="status">
          <div><Icon name="clock" size={22}/><strong>{msg("Загрузка каталога…")}</strong></div>
          <p>{page.query ? msg("Покажем результаты, когда каталог будет готов.") : msg("Уже можно ввести запрос в поиск.")}</p>
          <div className="lib-placeholder" aria-hidden="true"><i/><i/><i/></div>
        </div>}
    </div>;
  return close ? <Dialog className="catalog" title={msg("Обзор системы")} close={close}>{content}</Dialog>
    : <div className="catalog catalog-page" role="main" aria-label={msg("Обзор системы")}>{content}</div>;
}

const sessionSaved = new Map<string,{pins:string[]; recent:string[]}>();
function Browser({ index, catalog, choose, page, move, input, submit, search:openSearch }: Props & {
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
  const quality = page.tab==="quality" && (!page.id || !!page.pick);
  const diagram = page.tab==="data" && !page.id && !page.type && page.mode!=="list";
  const operations = page.tab==="infra" && !page.type && (!page.id || !!page.pick) && page.mode!=="list";
  const connection=page.tab==="all" && page.id && page.link ? index.workspace?.links.find(l=>l.id===page.link) : undefined;
  const contextual = (quality || operations || !!connection) && !!page.id;
  const trail=readTrail();
  const focused=page.tab==="all" && !!page.id && !connection &&
    (trail?.back==="К модулю" || trail?.back==="К разбору запроса");
  const scope:Page={tab:page.tab,mode:page.mode,env:page.env,project:page.project,group:page.group,match:page.match,
    severity:page.severity,root:page.root,status:page.status,pick:page.pick};
  const selected = page.id && catalog.nodes.get(page.id);
  const items = useMemo(() => {
    const all=[...catalog.nodes.values()];
    return page.project ? all.filter(n=>n.project===page.project) : all;
  }, [catalog,page.project]);
  const available=useMemo(()=>{
    const sections=new Set<string>();
    for(const item of items) if(item.type!=="project") {sections.add(group(item));if(item.grpc) sections.add("flows");}
    sections.add("home");
    sections.add("modules");
    sections.add("saved");
    if (catalog.edges.length || index.workspace?.links.length) {
      sections.add("map");
      sections.add("path");
    }
    if(index.workspace?.projects.length)sections.add("map");
    return sections;
  },[items,catalog,index]);
  const visible=tabs.filter(([tab])=>available.has(tab) || tab===page.tab);
  const hidden=tabs.filter(([tab])=>!available.has(tab) && tab!==page.tab);
  const applications=useMemo(()=>{
    const apps=new Map<string,string>();
    for (const item of items) if (isOperation(item.type)) {
      apps.set(item.appId ?? "?",item.app ?? msg("Приложение неизвестно"));
    }
    return [...apps];
  },[items]);
  const modules=page.tab==="modules";
  const local=modules || page.tab==="flows" || page.tab==="code" || page.tab==="saved";
  const search = local ? "" : page.query?.trim() ?? "";
  const termKey=key+":alias:"+search.toLowerCase();
  const [overrides,setOverrides]=useState(new Map<string,string>());
  const alias=overrides.get(termKey) ?? readAlias(search,termKey);
  const terms=useMemo(()=>searchTerms(search,alias),[search,alias]);
  const bookmarks=page.tab==="saved" ? saved : undefined;
  const recent=bookmarks && recentOrder(bookmarks.recent);
  const direct = useMemo(() => {
    if (page.tab==="modules" || tree || quality || diagram || operations || connection || page.tab === "home" || page.tab === "map" || page.tab==="path") return [];
    if(bookmarks && recent) return [...new Set(page.section==="recent" ? [...recent,...bookmarks.pins] : [...bookmarks.pins,...recent])].flatMap(id=>{
      const item=catalog.nodes.get(id);
      return item && (!page.project || item.project===page.project) ? [item] : [];
    });
    if(local) {
      const section=items.filter(n=>group(n)===page.tab || (page.tab==="flows" && n.grpc));
      if(page.tab==="flows") return section;
      // Lead with components people can open to understand the application.
      const components:Item[]=[], other:Item[]=[];
      for(const item of section) {
        (entryTypes.has(item.type) ? components : other).push(item);
      }
      return components.concat(other);
    }
    const filtered = page.tab === "all" && !page.app && !page.type && !page.severity ? items : items.filter(n => (page.tab === "all" || group(n) === page.tab) &&
      inScope(n, {appId:page.app}) && (!page.type || page.type === n.type) && (!page.severity || page.severity === n.severity));
    if (!search) return filtered;
    const hits=findItems(filtered,search,page.tab==="all" ? item=>moduleMatch(catalog,item,search)+" "+(item.description ?? "") : undefined);
    // Break ties among leading namesakes only. Keep exact paths and project
    // filters ahead of every weaker match.
    if (hits.length>1 && declaredModule(hits[0]) && hits[1].label===hits[0].label) {
      let end=1;
      while (end<hits.length && hits[end].label===hits[0].label && declaredModule(hits[end])) end++;
      const equal=hits.slice(0,end);
      equal.sort((a,b)=>Number(!!moduleOverview(catalog,b))-Number(!!moduleOverview(catalog,a)));
      return equal.concat(hits.slice(end));
    }
    return hits;
  }, [catalog, items, search, tree, quality, diagram, operations, connection, page.tab, page.app, page.type, page.severity, page.project, page.section, local, bookmarks, recent]);
  const searching=page.tab==="all" && !!search;
  const alternative=useMemo(()=>searching && terms.length && (!direct.length || alias)
    ? findAlternative(catalog,items,terms,page.app,page.type,page.severity)
    : undefined,[searching,terms,direct,alias,items,page.app,page.type,page.severity,catalog]);
  const results=useMemo(()=>alternative ? [...new Set([...direct,...alternative.hits])] : direct,[direct,alternative]);
  const list=useMemo(()=>searching && page.section ? results.filter(item=>group(item)===page.section) :
    results,[results,searching,page.section]);
  const visit = (item: Item, line?: number, parent?:Item|WorkspaceLink, impact=false) => {
    if(page.tab==="saved") keepRecentOrder(saved.recent);
    edit({ recent:[item.id, ...saved.recent.filter(id => id !== item.id)].slice(0, 20) });
    if (parent && "caller" in parent) {
      move({tab:"all",link:parent.id,id:item.id,line:line?.toString()},false,
        {back:"К связи",title:serviceTitle(parent),inspect:true});
      return;
    }
    if (connection) {
      move({tab:"all",link:connection.id,id:item.id,line:line?.toString()});
      return;
    }
    if (parent || contextual) {
      move({...scope,pick:parent?.id ?? page.pick,id:item.id,line:line?.toString(),impact:impact?"1":undefined},
        false,parent ? {inspect:true,back:quality?"К риску":"К ресурсу",title:parent.label} : undefined);
      return;
    }
    if (page.impact && page.type==="rpc_field" && item.type==="rpc_field") {
      move({...page,id:item.id,access:undefined,line:undefined});
      return;
    }
    if (page.tab==="all" && declaredModule(item) && page.query && !page.id) {
      move({tab:"modules",id:item.id,query:alternative?.hits.includes(item)?alternative.term:page.query,project:page.project},false,
        {back:"К результатам поиска",title:page.query});
      return;
    }
    if (page.tab==="modules" && declaredModule(item)) {
      move({...listPage(page),id:item.id,entryType:page.section});
      return;
    }
    move({ ...(diagram ? {tab:"data",project:page.project,mode:"list"} : tree || density || page.tab === "map" || page.tab === "path" ? {tab:"all"} : page), id:item.id, line:line?.toString(), impact:undefined, consumer:undefined, impactEntry:undefined, impactDepth:undefined, impactLimit:undefined, review:undefined, access:undefined, job:undefined, sender:undefined, receiver:undefined, stage:undefined });
  };
  // Announce after typing stops. A status created with the message already
  // inside it is skipped by some screen readers on the first empty search.
  const inCode=searching && page.mode==="source";
  const emptySearch=searching && !inCode && !list.length && !page.id;
  const emptyNotice=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const notice=emptyNotice.current;
    if (!notice || !emptySearch) return;
    const timer=window.setTimeout(()=>{
      notice.textContent=msg("Совпадений нет. Попробуйте часть пути или имя метода.");
    },400);
    return ()=>{
      window.clearTimeout(timer);
      notice.textContent="";
    };
  },[emptySearch,search]);
  const urlMatch=address(search);
  const ambiguousAddress=!!(urlMatch && list[0]?.type==="route" && list[1]?.type==="route" &&
    urlMatch(list[0].label) && urlMatch(list[1].label));
  const selectedRoute = selected && requestEntry(index,selected.id);
  const section = tabs.find(t => t[0] === page.tab);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (page.id) panel.current?.focus({ preventScroll: true });
    if (panel.current) panel.current.scrollTop = 0;
  }, [page.id]);
  const types = useMemo(() => {
    if (local || tree || quality || diagram || operations || ["map","path","home"].includes(page.tab)) return [];
    const result = new Set<GraphNodeType>();
    for (const n of items) if (page.tab === "all" || group(n) === page.tab) result.add(n.type);
    return [...result].sort();
  },[local, tree, quality, diagram, operations, page.tab, items]);
  useImperativeHandle(submit,()=>()=> {
    if (density)document.querySelector<HTMLButtonElement>('.density-cell[aria-pressed="true"]')?.focus();
    else if (inCode)document.querySelector<HTMLButtonElement>(".code-results .lib-row")?.focus();
    else if (searching && list[0] && !ambiguousAddress && list[0].label!==list[1]?.label) {
      if (list.length===1 || urlMatch?.(list[0].label) || list[0].id===search ||
        list[0].label.toLowerCase()===search.toLowerCase()+"module") visit(list[0]);
      else document.querySelector<HTMLButtonElement>(".lib-results [data-id]")?.focus();
    }
  });
  const parent=page.pick ? catalog.nodes.get(page.pick) : undefined;
  const parentLabel=connection ? serviceTitle(connection) : !parent ? msg("Объект недоступен") : quality ? riskTitle(parent) :
    parent.ops ? caption(parent)+" · "+parent.label : parent.label;
  const step=quality && parent && selected ? cycleStep(catalog,parent,selected) : undefined;
  const detailMove:Move=(next,replace)=>{
    const external=contextual && selected && (next.tab!==page.tab || !next.id);
    move(next,replace,external ? {back:"К карточке",title:selected.label} : undefined);
  };
  const pinLabel=page.id && saved.pins.includes(page.id) ? msg("Сохранено") : msg("В избранное");
  const details=page.id ? <div className={"lib-detail"+(contextual || focused?" context-card":"")} ref={panel} tabIndex={-1} role="region" aria-label={selected ? (msg("Карточка ·")+" ") + selected.label : msg("Объект отсутствует")}>
        <div className="lib-caption">{focused ? <span/> : contextual ?
          <Button className="context-back" variant="link" onClick={()=>trail?.inspect ? returnToOrigin(trail) :
            connection ? move({tab:"map",mode:"links",project:connection.source,pick:connection.id}) : move(scope)}>
            <Icon name="left"/>{connection?msg("К связи"):quality?msg("К риску"):msg("К ресурсу")}</Button> :
          <Button variant="link" onClick={() => {
            move(local ? listPage(page) : {...page,mode:page.tab==="data"?"list":page.mode,id:undefined, line:undefined, impact:undefined, consumer:undefined, impactEntry:undefined, impactDepth:undefined, impactLimit:undefined, review:undefined, access:undefined});
            if(local && history.state?.cursor?.result) return;
            requestAnimationFrame(()=>{
              const item=document.querySelector<HTMLButtonElement>('.lib-results [data-id="'+CSS.escape(page.id!)+'"]');
              (item ?? document.querySelector<HTMLInputElement>(".catalog-filter input") ?? input.current)?.focus();
            });
          }}><Icon name="left"/>{modules ? msg("К списку модулей") : msg("К списку")}</Button>}
          {selected && <Button className="detail-pin" variant="outline" aria-label={pinLabel} title={pinLabel} aria-pressed={saved.pins.includes(page.id)} onClick={() =>
            toggle(selected.id)}>
            <Icon name="star"/><span>{pinLabel}</span></Button>}</div>
        {contextual && <div className="context-origin">
          <span>{connection?msg("Связи сервисов"):quality?msg("Качество"):msg("Инфраструктура")}</span><Icon name="right" size={14}/>
          <strong>{parentLabel}</strong><Icon name="right" size={14}/><span>{page.impact?msg("Влияние"):page.line && selected && (selected.type==="method" || selected.type==="function")?msg("Исходный код"):step ?? msg("Карточка")}</span>
        </div>}
        {contextual && trail?.inspect && trail.distance>1 && <Button variant="link" className="context-prior"
          onClick={()=>window.history.back()}><Icon name="back"/>{msg("На шаг назад")}</Button>}
        {selected ? <Details index={index} key={selected.id} item={selected} choose={choose} openMember={(member,line)=>
          move({tab:declaredModule(member)?"modules":"all",id:member.id,line:line?.toString()},false,{back:"К модулю",title:selected.label})} code={index.methods[selected.id]?.code || undefined} {...{visit,catalog,page}} move={detailMove} open={selectedRoute ? () => choose(selected.id, 0) : undefined}/>
          : <p>{msg("Объект отсутствует в этом снимке. Выберите другой результат.")}</p>}
      </div> : null;
  return <>
    <div ref={emptyNotice} className="sr-only" aria-live="polite" aria-atomic="true"/>
    <div className="lib-tabs">{visible.map(([tab,label,icon]) =>
      <Button key={tab} aria-pressed={page.tab === tab} onClick={() => move({tab, project:page.project})}><Icon name={icon}/>{label}</Button>)}
      {!!hidden.length && <Select label={msg("Все разделы")} value="" onChange={e=>move({tab:e.target.value,project:page.project})}>
        <option disabled value="">{msg("Все разделы")}</option>
        {tabs.map(([tab,label])=><option key={tab} value={tab}>{label}{available.has(tab)?"":(" "+msg("· нет данных"))}</option>)}
      </Select>}
    </div>
    <div className="lib-switch">
      <Select label={msg("Раздел")} value={page.tab} onChange={e => move({tab:e.target.value,project:page.project})}>
        {visible.map(([tab,label]) => <option key={tab} value={tab}>{label}</option>)}
        <option value="all">{msg("Все объекты")}</option>
        {!!hidden.length && <optgroup label={msg("Все разделы")}>{hidden.map(([tab,label])=>
          <option key={tab} value={tab}>{label}{" "+msg("· нет данных")}</option>)}</optgroup>}
      </Select>
      {page.tab==="saved"
        ? <Button onClick={()=>move({tab:"home",project:page.project})}><Icon name="back"/>{msg("Обзор")}</Button>
        : <Button onClick={()=>move({tab:"saved",project:page.project})}><Icon name="star"/>{msg("Избранное")}</Button>}
    </div>
    {trail && !trail.inspect && <div className="context-trail">
      <Button variant="link" onClick={()=>returnToOrigin(trail)}><Icon name="left"/>{msg(trail.back)}</Button>
      <span title={trail.title}>{trail.title}</span><Icon name="right"/><strong>{section?.[1] ?? msg("Карточка")}</strong>
    </div>}
    {page.tab==="home" && page.mode==="clients" ? <Clients {...{index,page,move,choose}}/> : density ? <Density {...{catalog,items,page,move,visit}}/> :
      tree ? <Files {...{catalog,page,move,visit}}/> :
      quality ? <QualityWorkspace page={scope} details={details} {...{catalog,move,visit,toggle}} pinned={saved.pins} projects={index.workspace?.projects.map(p=>p.id) ?? []}/> :
      operations ? <InfrastructureWorkspace page={contextual ? scope : page} details={details} {...{catalog,move,visit}}/> :
      diagram ? <DataWorkspace {...{catalog,page,move,visit,index,choose}}/> :
      page.tab==="path" ? <Journey {...{catalog,index,page,move,visit,choose}}/> :
      page.tab === "map" ? <ArchitectureMap {...{index,catalog,page,move,choose,visit}}/> :
    <div className={"lib-body" + (modules ? " modules-body" : "") + (page.id ? " with-detail" : "")}>
      {connection || focused ? null : modules ? <ModuleList {...{items,page,move,catalog,visit}} pins={saved.pins} projects={index.workspace?.projects}/> :
        local ? <CatalogList key={page.tab} {...{page,move,visit,applications,saved,edit}} items={list}
        title={section![1]} projects={index.workspace?.projects} project={index.workspace?undefined:index.project}/> :
      <div className={"lib-content"+(page.tab==="home" ? " dashboard" : "")} key={page.tab + page.project + page.type + search}>
        <div className="lib-caption">
          {page.tab==="home" ? <div className="dashboard-title">
            <h1>{page.project || index.project}</h1>
            <p>{index.workspace && !page.project ? msg("Обзор системы") : msg("Обзор проекта")}
              {" · "}{index.workspace ? <span title={index.workspace.revision}>{page.project ? index.project : index.workspace.discovered!==undefined ?
                (msg("Выбрано проектов")+" ")+index.workspace.projects.length+(" "+msg("из")+" ")+index.workspace.discovered :
                (msg("Проектов по конфигурации ·")+" ")+index.workspace.projects.length}</span> : new Date(index.snapshot).toLocaleString(locale,{day:"numeric",month:"long",hour:"2-digit",minute:"2-digit"})}</p>
          </div> : <h2>{section?.[1] ?? msg("Результаты")}</h2>}
          {page.tab==="infra" && !page.id && <Button variant="outline" onClick={()=>move({tab:"infra",project:page.project})}><Icon name="config"/>{msg("Обзор инфраструктуры")}</Button>}
          {page.tab==="data" && !page.id && <Button variant="outline" onClick={()=>move({tab:"data",project:page.project})}><Icon name="read"/>{msg("Схема БД")}</Button>}
          {index.workspace && <Select label={msg("Проект")} value={page.project ?? ""} onChange={e => move({ tab:page.tab, mode:page.mode, type:page.type, project:e.target.value,query:page.query })}>
            <option value="">{msg("Все проекты")}</option>
            {index.workspace.projects.map(p => <option key={p.id} value={p.id}>{p.directory??p.id}</option>)}
          </Select>}
          {page.tab==="home" && (applications.length>1 || page.app) &&
            <Select label={msg("Приложение для HTTP и GraphQL")} value={page.app ?? ""} onChange={e=>move({...page,app:e.target.value,id:undefined,sample:undefined})}>
              <option value="">{msg("Все приложения")}</option>
              {applications.map(([id,label])=><option key={id} value={id}>{label}</option>)}
            </Select>}
          {!inCode && page.tab !== "home" && page.tab !== "quality" &&
            <Select label={msg("Тип объекта")} value={page.type ?? ""} onChange={e => move({...page,type:e.target.value,id:undefined,section:undefined})}>
              <option value="">{msg("Все типы")}</option>{types.map(t => <option key={t} value={t}>{kinds[t] ?? t}</option>)}
            </Select>}
          {page.tab === "quality" && <Select label={msg("Важность")} value={page.severity ?? ""} onChange={e => move({...page, severity:e.target.value,id:undefined})}>
            <option value="">{msg("Любая важность")}</option>{Object.entries(severity).map(([k,v]) => <option key={k} value={k}>{v}</option>)}
          </Select>}
        </div>
        {page.tab === "home" ? <Overview {...{ index, items, page, move, choose, visit, catalog, openSearch }}/> :
          <>
            {searching && <Button variant="outline" aria-pressed={inCode} className="source-toggle"
              onClick={()=>move({tab:"all",project:page.project,query:page.query,mode:inCode?undefined:"source"})}>
              <Icon name="call"/>{inCode ? msg("Вернуться к объектам") : msg("Искать в коде")}</Button>}
            {inCode ? <>
              {!!terms.length && <div className="search-help"><div>{msg("Поиск по термину в коде")}
                {terms.map(term=><Button key={term} variant="outline" onClick={()=>move({...page,query:term,id:undefined,line:undefined})}>{term}</Button>)}
              </div></div>}
              <CodeSearch key={search} {...{catalog,index,items,visit}} query={search}/>
            </> : <>
            {searching && !page.id && !page.type && !page.section && !page.app && !!index.clients?.length && <SearchClients {...{index,page,move}}/>}
            {searching && <SearchGroups {...{results,page,move}}/>}
            {searching && <SearchHelp key={termKey} page={page} items={list} terms={terms} alias={alias} used={alternative?.term}
              focus={()=>input.current?.focus()} move={move} save={value=>{
                const term=cleanSearch(value);
                setOverrides(new Map(overrides).set(termKey,term));
                try {if(term)localStorage.setItem(termKey,term);else localStorage.removeItem(termKey);} catch { /* Session-only fallback */ }
              }}/>}
            {searching && !list.length && <p className="no-search-result">{msg("Совпадений нет. Попробуйте часть пути или имя метода.")}</p>}
            {!list.length && (page.query || page.type || page.severity || page.project || page.app) &&
              <Button variant="link" onClick={() => {move({tab:page.tab});input.current?.focus();}}>{msg("Сбросить фильтры")}</Button>}
            {ambiguousAddress && <p className="lib-scope">{msg("Подходят несколько маршрутов. Сверьте метод, проект и путь.")}</p>}
            {!ambiguousAddress && search && list[0] && list[0].label===list[1]?.label &&
              <p className="lib-scope">{declaredModule(list[0]) ? msg("Одинаковые имена модулей. Сравните проекты и точки входа.") : msg("Несколько объектов с таким именем. Выберите проект и файл в списке.")}</p>}
            {(!searching || !!list.length) && <Results project={index.workspace?undefined:index.project}
              hint={searching ? item=>{
                const match=moduleHint(catalog,item,alternative?.hits.includes(item) ? alternative.term : search);
                const scope=moduleOverview(catalog,item);
                if(match || scope)return [match && msg("Совпадение")+" · "+match,scope].filter(Boolean).join(" · ");
                if(item.type==="table")return [item.clickhouse && "ClickHouse",item.storage?.schema,item.storage?.model].filter(Boolean).join(" · ") || undefined;
                if(item.type==="route" && urlMatch?.(item.label) && !item.label.toLowerCase().includes(search.toLowerCase()))
                  return msg("Подходит по шаблону пути. Проверьте метод и проект.");
                return undefined;
              } : undefined}
              key={JSON.stringify([page.severity,page.app,page.query,page.section,page.type])} items={list} visit={visit} selected={page.id} pins={saved.pins}/>}
            </>}
          </>}
      </div>}
      {details}
    </div>}
  </>;
}

function findAlternative(catalog:CatalogIndex,items:Item[],terms:string[],app?:string,type?:string,severity?:string) {
  const scoped=items.filter(n=>inScope(n,{appId:app}) && (!type || type===n.type) && (!severity || n.severity===severity));
  for (const term of terms) {
    // Skip a full sort for each missing term in a large workspace.
    const lower=term.toLowerCase();
    const parts=lower.split(/\s+/);
    const candidates=scoped.filter(n=>{
      const text=[n.label,n.name,n.file,n.app,n.description,moduleMatch(catalog,n,term)].join(" ").toLowerCase();
      return parts.every(t=>text.includes(t));
    });
    const hits=findItems(candidates,term,n=>moduleMatch(catalog,n,term)+" "+(n.description??""));
    if(hits.length) {
      // A user describing a feature needs an entrance before its DTO or test.
      // Keep exact names, paths and identifiers ahead of this preference.
      const priority=(n:Item)=>n.label.toLowerCase()===lower || n.id===term ? 4 :
        declaredModule(n) ? 3 : isOperation(n.type) ? 2 : n.type==="method" ? 1 : 0;
      return {term,hits:hits.sort((a,b)=>priority(b)-priority(a))};
    }
  }
}

function readAlias(query:string,key:string) {
  if (!query) return;
  try {return localStorage.getItem(key) ?? undefined;} catch {return;}
}

function SearchGroups({results,page,move}:{results:Item[];page:Page;move:Move}) {
  const counts=useMemo(()=>{
    const total=new Map<string,number>();
    for(const item of results) total.set(group(item),(total.get(group(item))??0)+1);
    return total;
  },[results]);
  const options=tabs.filter(([id])=>counts.has(id) || id===page.section);
  if(options.length<2 && !page.section) return null;
  const select=(section?:string)=>move({tab:"all",query:page.query,project:page.project,app:page.app,section,type:page.type});
  return <div className="catalog-types search-groups" role="group" aria-label={msg("Где искать")}>
    <Button variant="outline" aria-pressed={!page.section} onClick={()=>select()}>{msg("Все")} <span>{results.length}</span></Button>
    {options.map(([id,label])=><Button key={id} variant="outline" aria-pressed={page.section===id}
      onClick={()=>select(page.section===id ? undefined : id)}>{label} <span>{counts.get(id)??0}</span></Button>)}
  </div>;
}

type Visit = (item: Item, line?: number, via?:WorkspaceLink) => void;
function CallSites({catalog,project,visit,http=false}:{catalog:CatalogIndex;project?:string;visit:Visit;http?:boolean}) {
  const sites=useMemo(()=>{
    const result=new Map<string,{owner:Item;topic:Item;line:number}>();
    for (const edge of catalog.edges) {
      if (!(http ? edge.httpBoundary : edge.kafkaPublisher)) continue;
      const owner=catalog.nodes.get(edge.from),topic=catalog.nodes.get(edge.to);
      if (!owner || !topic || (project && owner.project!==project)) continue;
      for (const line of edge.lines ?? []) result.set((owner.file ?? owner.id)+":"+line,{owner,topic,line});
    }
    return [...result.values()];
  },[catalog,project,http]);
  const [show,setShow]=useState(false);
  if (!sites.length) return null;
  return <details className={http ? "http-sites" : "kafka-sites"} onToggle={e=>setShow(e.currentTarget.open)}>
    <summary>{http ? msg("HTTP без установленного адресата") : msg("Места отправки в Kafka")} · {sites.length}</summary>
    <p>{http ? msg("Atlas нашёл вызов, но не смог определить адрес или параметры. Откройте строку вызова, чтобы проверить их.") : msg("Здесь учитываются строки отправки в исходниках. В связях сервисов учитываются настроенные переходы к получателям.")}</p>
    {show && <div>{sites.map(({owner,topic,line})=><Button key={owner.id+":"+line} className="lib-row"
      title={msg("Открыть файл отправителя")} onClick={()=>visit(owner,line)}>
      <span>{owner.label}<small>{owner.project} · {topic.label}{!http && " · L"+line}</small></span><Icon name="file"/>
    </Button>)}</div>}
  </details>;
}

function RecordedRequests({index,page,choose}:{index:RequestIndex;page:Page;choose:Choose}) {
  const roots=new Map(index.runtimePaths?.filter(p=>p.parent===-1).map(p=>[p.edge,p]));
  const rows=index.routes.flatMap(route=>{
    if ((page.project && page.project!==route.project) || (page.app && page.app!==route.app?.id)) return [];
    return route.handlers.flatMap(handler=>{
      const observed=handler.observations && roots.get(handler.edgeIds[0]);
      return observed ? [{route,handler,observed}] : [];
    });
  });
  if (!rows.length) return null;
  return <section className="recorded-requests">
    <h3><Icon name="play" size={16}/>{rows.every(r=>r.observed.test) ? msg("Запросы из тестового запуска") : msg("Запросы из журнала")}</h3>
    <p>{msg("Выберите запрос, чтобы увидеть, до каких методов он дошёл. Число показывает, сколько раз запускался обработчик.")}</p>
    <div>{rows.map(({route,handler,observed})=><Button key={handler.edgeIds[0]} className="lib-row"
      onClick={()=>choose(route.id,0,undefined,handler.target)}>
      <span>{route.label}<small>{[route.project,handler.label,observed.test && msg("Тест")].filter(Boolean).join(" · ")}</small></span>
      <b>× {observed.count}</b><Icon name="right"/>
    </Button>)}</div>
  </section>;
}

function CallSummary({links,move,project}:{links:WorkspaceLink[];move:Move;project?:string}) {
  const groups=[
    ["linked",links.some(l=>l.automatic) && !links.some(l=>l.status==="linked" && !l.automatic) ?
      msg("Найдено автоматически по коду") : msg("Найден обработчик")],["external",msg("Внешний сервис")],
    ["unresolved",msg("Проверить получателя")],["ambiguous",msg("Несколько адресатов")],
    ["incompatible",msg("Пути не совпадают")],
  ] as const;
  return <section className="call-summary" aria-label={msg("Связи сервисов")}>
    <b>{msg("Связи сервисов")} · {links.length}</b>
    {groups.map(([status,title])=>{
      const matches=links.filter(l=>l.status===status);
      if (!matches.length) return null;
      const first=matches[0];
      const review=!["linked","external"].includes(status);
      return <Button key={status} data-review={review} onClick={()=>move(matches.length===1 ?
        {tab:"map",mode:"links",project:project ?? first.source,pick:first.id} :
        {tab:"map",mode:"calls",project,status})}>
        <Icon name={review?"warn":status==="linked"?"path":"external"} size={16}/>
        <span>{title} · {matches.length}</span><Icon name="right" size={14}/>
      </Button>;
    })}
  </section>;
}

function Overview({ index, items, page, move, visit, choose, catalog, openSearch }: {
  openSearch?:()=>void;
  index: RequestIndex; items: Item[]; page: Page; move: Move; visit: Visit; choose: Choose; catalog: CatalogIndex;
}) {
  const workspace = index.workspace;
  const projects = workspace?.projects.filter(p => !page.project || p.id === page.project) ?? [];
  const scoped = workspace?.links.filter(l => !page.project || involvesProject(l,page.project)) ?? [];
  const needle = page.match?.trim().toLowerCase();
  const links = scoped.filter(l => (!page.status || l.status === page.status) &&
    (!needle || [l.operation, l.caller, l.addressConflict?.operation, l.addressConflict?.site.file, l.configuration?.variable, l.source, l.destination, l.applications?.from, l.applications?.fromApps?.join(" "), l.applications?.to, l.client, l.channel?.group, l.channel?.cluster, l.site.file, l.server?.file, l.grpcClients?.flatMap(c=>[c.file,...c.variables]).join(" ")].some(s => s?.toLowerCase().includes(needle))));
  const packages = workspace?.packages?.filter(p => !page.project || [p.consumer,p.provider].includes(page.project)) ?? [];
  const scopedItems = useMemo(() => page.app ? items.filter(n => inScope(n, {appId:page.app})) : items, [items,page.app]);
  const counts = useMemo(() => countByType(scopedItems), [scopedItems]);
  const groupCount = (type: GraphNodeType) => counts[type] ?? 0;
  const moduleCount=useMemo(()=>items.filter(declaredModule).length,[items]);
  const metrics = [
    ["modules","module",msg("Модули"),"box"], ["flows","route","HTTP","handler"], ["flows","graphql_operation","GraphQL","call"],
    ["flows","scheduled_job",msg("Расписания"),"clock"], ["flows","message_topic",msg("События"),"publish"],
    ["data","table",msg("Таблицы"),"read"], ["quality","risk",msg("Риски"),"check"],
  ] as const;
  const routes = scopedItems.filter(n => n.type === "route" || n.type === "graphql_operation");
  const background=items.filter(item=>item.grpc || ["scheduled_job","message_topic","queue","rpc_contract"].includes(item.type));
  const examples=(routes.length ? routes : background).slice(0,5);
  const linked = scoped.filter(link=>link.status==="linked").length;
  const external=scoped.filter(link=>link.status==="external").length;
  const unresolved=scoped.length-linked-external;
  const explore=workspace && !page.link && !page.status && !page.match && (!linked || workspace.discovered!==undefined);
  const entries=new Map<string,{http:number;graphql:number}>();
  for (const item of routes) {
    if (!item.project) continue;
    const counts=entries.get(item.project) ?? {http:0,graphql:0};
    if (item.type==="route") counts.http++;
    else counts.graphql++;
    entries.set(item.project,counts);
  }
  const ordered=[...entries].sort(([,a],[,b])=>b.http+b.graphql-a.http-a.graphql);
  const captions={
    module:msg("Объявления в коде"),scheduled_job:msg("Запуск по расписанию"),message_topic:msg("Темы сообщений"),
    route:workspace && !page.project ? (msg("Проектов с HTTP ·")+" ")+ordered.filter(([,p])=>p.http).length : msg("Маршруты запросов"),
    graphql_operation:workspace && !page.project ? (msg("Проектов с GraphQL ·")+" ")+ordered.filter(([,p])=>p.graphql).length : msg("Операции GraphQL"),
    table:msg("Таблицы в схеме"),risk:msg("Требуют проверки"),
  };
  const otherCount=projects.filter(p=>p.available && !entries.has(p.id)).length;
  const showStart=!page.link && !page.status && !page.match;
  const detail = links.find(l => l.id === page.link) ?? links.find(l => l.protocol === "grpc") ?? links[0];
  return <>
    {!workspace && groupCount("file")>0 && !!catalog.stacks?.length && !index.routes.length && !background.length &&
      <div className="lib-scope" role="status"><Icon name="warn"/>
        <div><strong>{msg("HTTP-маршрутов нет")}</strong>{msg("Для поиска соседних проектов запустите")+" "}<code>atlas scan</code>{" "+msg("в общей папке. Для одного проекта выберите его папку через")+" "}<code>--path</code>.</div>
      </div>}
    {!workspace && !index.clients && (!groupCount("file") || !catalog.stacks?.length) && <div className="lib-scope" role="status">
      <Icon name="file"/><div>{!groupCount("file") ? <><strong>{msg("Файлов для анализа нет")}</strong>{msg("Проверьте корневую папку и исключения, затем повторите сканирование.")}</> :
        <><strong>{msg("NestJS не обнаружен")}</strong>{msg("Анализ маршрутов ограничен. Откройте файлы и доступные ресурсы проекта.")}</>}</div>
      {!!groupCount("file") && <Button variant="outline" onClick={()=>move({tab:"code",type:"file"})}>{msg("К файлам")}</Button>}
    </div>}
    {workspace && page.project && !projects.length && <div className="lib-scope" role="status">{msg("Этого проекта нет в отчёте.")}<Button variant="link" onClick={()=>move({tab:"home"})}>{msg("Все проекты")}</Button>
    </div>}
    {page.app && <p className="lib-scope-note">{msg("Приложение выбрано для HTTP и GraphQL. Остальные показатели относятся ко всему проекту.")}</p>}
    {showStart && workspace && !page.project && <ScanScope {...{index,workspace,move}}/>}
    {showStart && <StartHere {...{page,move}} items={scopedItems}
      clients={index.clients?.some(c=>!page.project || c.project===page.project)} workspace={!!workspace} search={openSearch}/>}
    <div className="lib-stats">
      {metrics.map(([tab,type,label,icon])=>{
        const count=type==="module" ? moduleCount : groupCount(type);
        if (!count) return null;
        return <Button key={type} title={captions[type]} onClick={()=>move({tab,type:tab==="flows"?type:undefined,
          project:page.project,app:tab==="flows" && isOperation(type)?page.app:undefined})}>
          <span><Icon name={icon}/>{label}</span><b>{count.toLocaleString(locale)}</b>
        </Button>;
      })}
    </div>
    {showStart && !!index.runtimePaths?.length && <RecordedRequests {...{index,page,choose}}/>}
    {showStart && !!scoped.length && <CallSummary links={scoped} move={move} project={page.project}/>}
    {showStart && !page.app && <><CallSites catalog={catalog} project={page.project} visit={visit}/>
      <CallSites http catalog={catalog} project={page.project} visit={visit}/></>}
    {showStart && workspace && <LinkSetup workspace={workspace} links={scoped} page={page} move={move}/>}
    {showStart && <div className="dashboard-explore">
      <RequestPreview {...{index,page,move,choose}} project={page.project} hasEntries={routes.length>0}/>
      {!!items.length && <div className="more-questions">
        <h3>{msg("Исследовать связи")}</h3>
        <Button className="lib-density-open" aria-label={msg("Связи объектов")} onClick={()=>move({tab:"home",mode:"density",project:page.project})}>
          <Icon name="grid"/><span>{msg("Связи объектов")}<small>{msg("Какие части кода связаны чаще всего")}</small></span><Icon name="right"/></Button>
        <Button aria-label={msg("Найти связь")} onClick={()=>move({tab:"path",project:page.project})}><Icon name="path"/>
          <span>{msg("Найти связь")}<small>{msg("Как связаны два объекта")}</small></span><Icon name="right"/></Button>
      </div>}
    </div>}
    {workspace && <div className="lib-meta">
      <span title={workspace.revision}>{msg("Окружение ·")+" "}{workspace.environment}</span>
      <span>{msg("Доступно проектов")+" "}{projects.filter(p => p.available).length}{" "+msg("из")+" "}{projects.length}</span></div>}
    {!!workspace?.unmatchedRuntime?.length && <p className="lib-scope-note" role="status">{msg("Связи без однозначного соответствия ·")+" "}{workspace.unmatchedRuntime.length}{msg(". Подробности в отчёте, раздел Unassigned observations.")}</p>}
    {workspace?.issues.filter(i=>i.startsWith("channel_") && (!page.project || i.split(" ")[1]?.startsWith(page.project+"/"))).map(issue=>{
      const [kind,app,transport,client,topic]=issue.split(" ");
      return <p className="lib-scope-note" key={issue}>
        {kind==="channel_publisher" ? msg("Отправитель не найден. Проверьте клиент и транспорт") :
          msg("Нет подходящей подписки. Проверьте шаблон темы")} · {app} · {transport} · {client} · {topic}
      </p>;
    })}
    {workspace?.issues.filter(i=>i.startsWith("outbox_writer ")).map(issue=><p className="lib-scope-note" key={issue}>{msg("Не удалось подтвердить место записи в outbox ·")+" "}{issue.slice(14)}</p>)}
    <div className="lib-overview">
      <section>
        {explore ? <>
          <h3>{msg("Где принимают запросы")+" "}<small>{msg("Проектов ·")+" "}{entries.size}</small></h3>
          <p className="project-intro">{entries.size ?
            msg("Выберите проект, чтобы открыть его запросы и обработчики.") :
            msg("В этой выборке нет распознанных HTTP-маршрутов и операций GraphQL.")}</p>
          {ordered.map(([id,{http,graphql}])=><Button key={id} className="lib-row"
            onClick={()=>move({tab:"flows",type:http && graphql?undefined:http?"route":"graphql_operation",project:id,app:page.app})}>
            <Icon name="handler"/><span>{id}</span>
            <small>{[http?"HTTP · "+http:"",graphql?"GraphQL · "+graphql:""].filter(Boolean).join(" / ")}</small><Icon name="right"/></Button>)}
          {!!otherCount && !page.app && <p className="project-intro">{msg("Проектов без HTTP и GraphQL ·")+" "}{otherCount}{msg(". На карте доступны их файлы и другие точки входа.")}</p>}
          {page.app && <Button variant="link" onClick={()=>move({tab:"home",project:page.project})}>{msg("Все приложения")}<Icon name="right"/></Button>}
          <Button variant="link" onClick={()=>move({tab:"map",mode:"projects"})}>{msg("Все проекты на карте ·")+" "}{workspace.projects.length}<Icon name="right"/></Button>
        </> : workspace ? <>
          <h3>{msg("Связи сервисов")+" "}<small>{links.length === scoped.length ? links.length : links.length + (" "+msg("из")+" ") + scoped.length}</small>
            <Button variant="link" onClick={() => move({tab:"map", project:page.project, pick:detail?.id})}><Icon name="map"/>{msg("На карте")}</Button></h3>
          {!!scoped.length && <div className="coverage" data-gap={!!unresolved}>
            <Icon name={!unresolved ? "check":"warn"}/>
            <div><strong>{msg("С обработчиком ·")+" "}{linked}{" "+msg("/ Внешние ·")+" "}{external}{" "+msg("/ Требуют проверки ·")+" "}{unresolved}</strong>
            {!!unresolved && <p>{scoped.some(l=>l.reason==="missing_binding")
              ? msg("Для части клиентов не указан сервис в atlas.workspace.yaml. Путь заканчивается на границе сервиса.")
              : msg("Выберите связь, чтобы проверить, где заканчивается путь.")}</p>}</div>
          </div>}
          {(scoped.length > 6 || scoped.some(l => l.status !== "linked")) && <div className="lib-link-filter">
            <label><Icon name="search"/><input type="search" placeholder={msg("Метод, файл, клиент или переменная")} aria-label={msg("Поиск связи")}
              value={page.match ?? ""} onChange={e => move({...page,link:undefined,match:e.target.value},!!page.match)}/></label>
            <Select label={msg("Статус связи")} value={page.status ?? ""} onChange={e => move({...page,link:undefined,status:e.target.value})}>
              <option value="">{msg("Все статусы")}</option>
              {[...new Set(scoped.map(l => l.status))].map(status => <option key={status} value={status}>
                {statuses[status]} · {scoped.filter(l => l.status === status).length}</option>)}
            </Select></div>}
          {!!detail && <Network {...{ detail, links, catalog, choose, visit }} select={link => move({...page,link})}
            workspaceLinks={workspace.links} follow={link=>move({tab:"home",link})}/>}
          {!detail && !!scoped.length && <Button variant="link" onClick={() => move({tab:"home",project:page.project})}>{msg("Совпадений нет · Сбросить фильтры")}</Button>}
          {!scoped.length && <p className="lib-empty">{msg("Подтверждённых переходов пока нет. Проверьте привязки клиентов в файле состава.")}</p>}
        </> : <>
          <h3>{(routes.length ? msg("Запросы") : msg("Точки входа"))+" "}<small>{routes.length || background.length}</small></h3>
          {examples.map(item => <Button className="lib-row" key={item.id} onClick={() => routes.length || item.grpc ? choose(item.id,0) :
            move({tab:"flows",type:item.type,id:item.id})}>
            <Icon name="play"/><span>{item.label}<small>{item.app ?? item.file}</small></span><Icon name="right"/></Button>)}
          {!examples.length && <p>{msg("Маршруты не найдены. Проверьте события, методы или файлы.")}</p>}
          <Button variant="link" onClick={() => move({tab:"flows",app:page.app})}>{msg("Все запросы и события")+" "}<Icon name="right"/></Button>
        </>}
      </section>
      <div>
        {explore && <section>
          <ProjectLinks links={scoped} move={move} project={page.project}/>
          <MessageMatches catalog={catalog} links={workspace.links} move={move} compact project={page.project}/>
        </section>}
        {workspace && !explore && showStart && <MessageMatches catalog={catalog} links={workspace.links} move={move} compact project={page.project}/>}
        {!!packages.length && <section>
          <h3>{msg("Версии контрактов")}</h3>
          {packages.map(p => <Button className="lib-row" key={p.consumer + "/" + p.provider}
            onClick={() => move(p.candidates ? { tab:"flows", project:p.consumer, type:p.resolved ? "route" : "unresolved_operation" }
              : {tab:"flows",project:p.provider,type:"rpc_contract"})}>
            <Icon name={p.status === "match" ? "check" : "file"}/>
            <span>{p.consumer} → {p.provider}
              <small>{p.status==="conflict" && p.packageVersion ? msg("Конфликт версий зависимости") : ({match:msg("Совпадают"),mismatch:msg("Версии различаются"),conflict:msg("Конфликт package.json и lock-файла"),unknown:msg("Версия не подтверждена")})[p.status]}</small>
              <small>{msg("Запрошено")+" "}{p.requested} · {p.lockfile??"lock"} {p.installed ?? "—"}{" "+msg("· исходники")+" "}{p.version}</small>
              {p.staleNpm && <small>{msg("Устаревшая версия в package-lock.json")} · {p.staleNpm}</small>}
              {p.packageVersion && <small>{msg("Установлено ·")+" "}{p.packageVersion}</small>}
              {!!p.candidates && <small>{msg("Подтверждено адресов")+" "}{p.resolved}{" "+msg("из")+" "}{p.candidates}</small>}
            </span><Icon name="right"/></Button>)}
        </section>}
        {workspace && !explore && <section>
          <h3>{msg("Состав системы")}</h3>
          {projects.map(p => <Button key={p.id} className="lib-row" onClick={() => move({ tab:"code",project:p.id })}>
            <Icon name={p.role === "contracts" ? "file" : "handler"}/>
            <span>{p.directory??p.id}<small title={[p.commit,p.revision].filter(Boolean).join(" · ")}>{p.available
              ? ["HTTP "+p.routes, (msg("Файлов")+" ")+p.files.toLocaleString(locale), p.version && "v"+p.version].filter(Boolean).join(" · ")
              : msg("Недоступен")}</small></span>
            <Icon name="right"/></Button>)}
        </section>}
        <section><h3>{msg("Риски по важности")}</h3>
          {Object.entries(severity).map(([level,label]) =>
            <Button className="lib-row" key={level} onClick={() => move({tab:"quality",severity:level,project:page.project})}>
              <span className={"lib-type " + level}>{label}</span><b>{items.filter(n => n.type==="risk" && n.severity === level).length}</b><Icon name="right"/>
            </Button>)}
        </section>
        {!!groupCount("unresolved_operation") && <section>
          <h3>{msg("Что не удалось определить")}</h3>
          <p className="project-intro">{msg("В коде есть операции, для которых Atlas не смог восстановить адрес.")}</p>
    {!!groupCount("unresolved_operation") && <Button className="unresolved-count" variant="link"
      onClick={()=>move({tab:"flows",type:"unresolved_operation",project:page.project,app:page.app})}>
      <Icon name="warn"/>{msg("Операции без адреса ·")+" "}{groupCount("unresolved_operation")}<Icon name="right"/>
    </Button>}
        </section>}
        {!workspace && <section><h3>{msg("Снимок проекта")}</h3>
          <div className="lib-counts">{(["file","service"] as const).map(type=>
            <Button key={type} disabled={!groupCount(type)} onClick={()=>move({tab:"code",type})}>
              {({file:msg("Файлы"),service:msg("Сервисы")} as Record<string,string>)[type]} · {groupCount(type)}
            </Button>)}</div>
          <small>{new Date(index.snapshot).toLocaleString(locale)}</small></section>}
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
    if (item) visit(item, id === detail.caller ? detail.site.startLine : id === detail.handler ? detail.server?.startLine : undefined,detail);
  };
  return <>
    <div className="lib-wire" tabIndex={-1} ref={card}>
      <Button onClick={() => jump(detail.caller)}><Icon name="call"/>{detail.applications?.fromApps?.join(", ") ?? detail.applications?.from ?? detail.source}<small>{detail.outbox?msg("Запись"):msg("Источник")}</small></Button>
      <div><span>{protocols[detail.protocol]}</span><i className={detail.status}/></div>
      <Button disabled={!detail.handler} onClick={() => jump(detail.handler)}><Icon name="handler"/>
        {detail.applications?.to ?? detail.destination ?? detail.client}<small>{detail.outbox?msg("Отправитель"):detail.handler ? msg("Получатель") : detail.destination ? msg("Из настроек") : msg("Адрес из кода")}</small></Button>
    </div>
    <LinkFacts {...{detail,catalog,visit,choose}}/>
    {!!detail.outbox?.groups.length && <div className="lib-candidates">
      <h3>{msg("Группы подписчиков")}</h3>
      {workspaceLinks.filter(l=>detail.outbox?.groups.includes(l.id)).map(l=>
        <Button key={l.id} variant="outline" onClick={()=>{follow(l.id);card.current?.focus();card.current?.scrollIntoView({block:"start"});}}>
          <Icon name="publish"/><span>{l.channel?.group} · {l.destination}<small>{msg("Реплик ·")+" "}{l.channel?.replicas ?? "?"} · {statuses[l.status]}</small></span><Icon name="right"/>
        </Button>)}
    </div>}
    <div className="lib-edges">{links.slice(0,limit).map(l => <Button className="lib-row" key={l.id}
      aria-pressed={l.id === detail.id} onClick={() => {
        select(l.id);
        card.current?.focus({preventScroll:true});
        card.current?.scrollIntoView({block:"start"});
      }}>
      <span className="lib-type">{protocols[l.protocol]}</span>
      <span>{l.operation}{l.channel && " · " + l.channel.group}<small>{serviceTitle(l)} · {statuses[l.status]}</small>
        {l.applications && <small>{l.source} · {callSite(l)}</small>}</span>
      <Icon name="right"/></Button>)}
      {links.length > limit && <Button variant="link" onClick={() => setLimit(limit + 20)}>{msg("Показать ещё")}</Button>}</div>
  </>;
}

function Details({ index, item, visit, catalog, open, page, move, code, choose, openMember }: { index:RequestIndex; openMember:(item:Item,line?:number)=>void; choose:Choose; code?:string; page:Page; move:Move; item: Item; visit: Visit; catalog: CatalogIndex; open?: () => void }) {
  const contextual=!!page.link && page.tab==="all" || !!page.pick && (page.tab==="quality" || page.tab==="infra");
  const displayName=(node:Item)=>contextual && node.type==="file" ? node.name ?? node.label :
    contextual && node.type==="risk" ? riskTitle(node) : node.label;
  const view = page.impact ? "impact" : "connections";
  const destination=view==="connections" && (item.type==="method" || item.type==="function" || item.type==="file") && page.line && /^[1-9]\d*$/.test(page.line)
    ? Number(page.line) : item.line;
  const setView = (next:string) => move({...page,impact:next === "impact" ? "1" : undefined,access:undefined});
  const [limit, setLimit] = useState(20);
  const group = (title:string, edges:Relation[], direction:"to"|"from") => edges.length ? <section>
    <h3>{title} <small>{edges.length}</small></h3>
    {edges.slice(0,limit).map(edge => {
      const other = catalog.nodes.get(edge[direction]);
      return other && <Button key={edge.id} className="lib-row" onClick={() => visit(other)}>
        <span>{displayName(other)}<small>{[edge.testSites?.map(s=>testBasis[s.basis]+(s.line ? " L"+s.line : "")).join(", ") ?? relations[edge.type] ?? edge.type,edge.detail,edge.lines?.map(l => "L" + l).join(", "),itemLocation(other)].filter(Boolean).join(" · ")}</small></span><Icon name="right"/>
      </Button>;
    })}
    {edges.length > limit && <Button variant="link" onClick={() => setLimit(limit + 40)}>{msg("Ещё связи")}</Button>}
  </section> : null;
  const incoming = catalog.incoming.get(item.id) ?? [];
  const outgoing = catalog.outgoing.get(item.id) ?? [];
  const parentTable = item.type==="table" ? item.id : item.type==="column" ? incoming.find(e=>e.type==="has_column")?.from :
    item.type==="index" ? outgoing.find(e=>e.type==="indexes")?.to :
    item.type==="constraint" ? incoming.find(e=>e.type==="contains")?.from : undefined;
  const facts=item.storage;
  const file=declaredModule(item) && item.project && item.file?.startsWith(item.project+"/") ?
    item.file.slice(item.project.length+1) : item.file;
  return <>
    <span className="lib-type">{kinds[item.type] ?? item.type}</span>
    {item.project && <span className="catalog-project">{item.project}</span>}
    <h2>{displayName(item)}</h2>
    {item.serviceReference && <p className="lib-scope">{msg("Здесь сервис используется. Его реализация в исходниках не найдена.")}</p>}
    {file && !item.schema && <p>{file}{destination && " · L" + destination}</p>}
    {item.schema && <p className="ia-schema">{[item.file && item.file+" · L"+item.line,item.schema.version && (msg("Версия")+" ")+item.schema.version,
      item.schema.output && (msg("Ответ")+" ")+item.schema.output,item.schema.tag && msg("Поле #")+item.schema.tag,
      item.type==="rpc_field" && item.detail].filter(Boolean).join(" · ")}</p>}
    {view==="connections" && item.type==="scheduled_job" && item.ops && <p className="lib-scope-note">
      {[scheduleSummary(item.ops,locale),item.ops.expression,item.ops.timeZone || msg("Часовой пояс неизвестен")].filter(Boolean).join(" · ")}
      <br/>{msg("Расписание задано в коде. Фактический запуск проверьте по журналу задачи.")}
    </p>}
    {view==="connections" && <>
    {(item.type==="method" || item.type==="function") && <SourcePreview key={page.line} item={item} line={page.line} revision={catalog.revision}
      file={item.project ? catalog.previewFiles?.[item.project] : undefined} code={code}/>}
    {declaredModule(item) && <ModuleEntries index={index} catalog={catalog} module={item} {...{page,move}}
      open={(id,handler,via)=>choose(id,0,item,handler,via)} visit={openMember}/>}
    {item.type==="module" && !declaredModule(item) && <p className="lib-scope">{msg("Есть ссылка на модуль. Его объявление в исходниках не найдено.")}</p>}
    {open && <Button variant="primary" onClick={open}><Icon name="play"/>{requestEntry(index,item.id)?.trigger ? msg("Проследить обработку") : msg("Разобрать запрос")}</Button>}
    <div className="lib-explore">
      {["file","folder","project"].includes(item.type) && <Button variant="link" onClick={()=>move(filePage(catalog,item))}><Icon name="folder"/>{msg("Дерево файлов")}</Button>}
      {item.ops && <Button variant="link" onClick={()=>move(infrastructurePage(item))}><Icon name={item.type==="scheduled_job"?"clock":"config"}/>{item.type==="scheduled_job"?msg("Действия задачи"):msg("В инфраструктуре")}</Button>}
      {item.migration && <Button variant="link" onClick={()=>move({tab:"data",mode:"migrations",pick:item.id,project:item.project})}><Icon name="history"/>{msg("Операции миграции")}</Button>}
      {item.clickhouse && <Button variant="link" onClick={()=>move({tab:"data",mode:"clickhouse",pick:item.id,project:item.project})}><Icon name="bars"/>{msg("Параметры ClickHouse")}</Button>}
      {parentTable && <Button variant="link" onClick={()=>move({tab:"data",root:parentTable,project:page.project})}><Icon name="read"/>{msg("Схема БД")}</Button>}
      <Button variant="link" onClick={() => move({tab:"map",root:item.id})}><Icon name="map"/>{msg("На карте")}</Button>
      <Button variant="link" onClick={() => move({tab:"path",from:item.id})}><Icon name="path"/>{msg("Путь отсюда")}</Button>
      <Button variant="link" onClick={() => move({tab:"path",from:item.id,trace:"1"})}><Icon name="handler"/>{msg("Трассировка")}</Button>
    </div>
    {item.type==="column" && facts && <>
      <p>{[facts.name,facts.type,facts.primary && "PK",facts.unique && "UNIQUE",
        facts.primary || facts.nullable===false?"NOT NULL":facts.nullable?"NULL":undefined].filter(Boolean).join(" · ")}</p>
      {facts.property && facts.property!==facts.name && <small>{msg("В модели ·")+" "}{facts.property}</small>}
    </>}
    {(item.type==="queue" || item.type==="message_topic" || item.cqrs) && <Delivery {...{item,catalog,page,move,visit}}/>}
    <ObjectRisks {...{item,catalog,move}}/>
    {contextual || item.type==="module" ? <details className="context-id"><summary>{msg("ID объекта")}</summary><code className="lib-id">{item.id}</code></details> :
      <code className="lib-id">{item.id}</code>}
    {item.description && !(contextual && item.type==="risk") && <p>{item.description}</p>}
    {item.detail && !(contextual && item.type==="risk") && !item.schema && <p>{item.type === "method" ? (msg("Возвращает")+" ") : ""}{item.detail}</p>}
    </>}
    <div className="switch">
      <Button aria-pressed={view === "connections"} onClick={() => setView("connections")}>{msg("Связи")}</Button>
      <Button aria-pressed={view === "impact"} onClick={() => setView("impact")}>{msg("Что затронет")}</Button>
    </div>
    {view==="impact" ? <Impact {...{index,choose,catalog,item,page,move,visit}}/> : <>
      {item.type==="test" && <p>{msg("Статические связи. Данных о запуске и покрытии нет.")}</p>}
      {item.type==="rpc_contract" && <section className="ia-fields">
        <h3>{msg("Поля ответа")}</h3>
        {outgoing.some(e=>catalog.nodes.get(e.to)?.type==="rpc_field") ?
          outgoing.map(e=>{
            const field=catalog.nodes.get(e.to);
            if (field?.type!=="rpc_field") return null;
            return <Button key={e.id} className="lib-row" onClick={()=>move({tab:"flows",type:"rpc_field",project:field.project,id:field.id,impact:"1"})}>
              <Icon name="path"/><span>{field.label}<small>{msg("Что затронет ·")+" "}{field.detail}</small></span><Icon name="right"/>
            </Button>;
          }) : <p>{msg("Нет доступных полей для анализа. Проверьте объявление ответа в схеме.")}</p>}
      </section>}
      {item.type==="module" ? <>
        {!declaredModule(item) && group(msg("Кто импортирует модуль"),incoming.filter(e=>e.type==="imports"),"from")}
        {group(msg("Другие исходящие связи"),outgoing.filter(e=>!["imports","provides","exports","contains"].includes(e.type) && !e.conditional),"to")}
        {group(msg("Другие входящие связи"),incoming.filter(e=>e.type!=="imports"),"from")}
      </> : <>{group(msg("Исходящие"),item.type==="rpc_contract" ? outgoing.filter(e=>catalog.nodes.get(e.to)?.type!=="rpc_field") : outgoing,"to")}{group(msg("Входящие"),incoming,"from")}</>}
      {!incoming.length && !outgoing.length && <p>{msg("Связи в этом снимке не найдены.")}</p>}
    </>}
  </>;
}
