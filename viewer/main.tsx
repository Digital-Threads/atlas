import {ProtoComparison,ReviewReason} from "./review-evidence";
import { applicationLabel } from "./application-label";
import { serviceTitle } from "./topology";
import { fieldText } from "./data-fields";
import { cleanSearch, findRoutes } from "./find";
import type { Item } from "../src/core/impact";
import { matchingContracts } from "../src/core/request-flow";
import { ClientCallers } from "./clients";
import { RequestSummary } from "./request-summary";
import { LanguageButton } from "./language";
import { msg } from "./i18n";
import { StepLink, stepFragment } from "./step-link";
import { StepPicker } from "./step-picker";
import { TableRequests } from "./table-requests";
import { batchSize } from "./request-settings";
import { AddressSource, ContractVersion } from "./link-facts";
import { rememberCatalog, readTrail, trailState, returnToOrigin, type Origin } from "./history";
import { Graphic } from "./graphic";
import { kinds } from "./labels";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { requestEntry, requestChoices, requestFlow, type FlowStep, type RequestIndex } from "../src/core/request-flow";
import { FlowMap } from "./map";
import { Icon } from "./icon";
import { branchView, describe, stepName, title } from "./scene";
import "@xyflow/react/dist/style.css";
import { Badge, Button, Dialog, IconButton, SearchField, SearchShortcut, useCompactSearch, Segments, Select } from "./ui";
import { Appearance, useAppearance } from "./appearance";
import { CatalogDialog, readPage, pushPage, type Page } from "./catalog";
import "./ui.css";
import "./style.css";

declare global {
  interface Window { __ATLAS_FLOW__?: RequestIndex }
}

type Focus = { effect?:boolean; via?:number[]; batch?: number; route: string; step: number; edge?: boolean; handler?: string };
const warnings: Record<string, string> = {
  missing_branch:msg("Этой ветки нет в снимке"),
  unresolved_call: msg("Не удалось определить следующий вызов"),
  missing_source: msg("Нет исходника одного из методов"), order: msg("Часть вызовов зависит от условий или выполняется параллельно. Номера показывают порядок разбора кода"),
  cycle: msg("Повторный вход в метод"), separate_branch: msg("Вложенные обработчики пропущены"),
  limit: msg("Достигнут лимит шагов"), multiple_handlers: msg("У адреса несколько обработчиков"),
  missing_handler: msg("Обработчик не найден"), missing_route: msg("Маршрут не найден"),
  unknown_prefix: msg("Глобальный префикс не определён"),
  unknown_address: msg("Адрес не определён"),
  remote_gap: msg("Межсервисный переход не подтверждён"),
  unknown_constraint: msg("Версия или хост не определены"),
  unknown_application: msg("Не удалось связать контроллер с запуском приложения"),
};

function category(route: RequestIndex["routes"][number]) {
  if (route.type==="unresolved_operation" || route.addressUnknown) return msg("Без адреса");
  if (route.type==="graphql_operation" || /^(?:[^:]+::)?graphql_operation:/.test(route.id)) return "GraphQL";
  return "HTTP";
}

function Search({ index, choose, close, searchAll }: { searchAll:(query:string,mode?:"source")=>void; index: RequestIndex; choose: (id: string) => void; close: () => void }) {
  const [text, setText] = useState("");
  const [cursor, setCursor] = useState<number>();
  const [kind, setKind] = useState("");
  const [application, setApplication] = useState("");
  const [limit, setLimit] = useState(50);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const applications = useMemo(() => {
    const groups = new Map<string, { name: string; count: number }>();
    for (const route of index.routes) {
      const id = route.app?.id ?? "?";
      const group = groups.get(id) ?? { name: applicationLabel(index,route) ?? msg("Не определено"), count: 0 };
      group.count++;
      groups.set(id, group);
    }
    return [...groups].sort(([, a], [, b]) => a.name.localeCompare(b.name));
  }, [index]);
  const scoped = applications.length > 1;
  const { exact, related } = useMemo(() =>
    findRoutes(index, text, application === "?" ? null : application || undefined), [index, text, application]);
  const matches = [...exact,...related];
  const groups = new Map<string,number>();
  for(const route of matches) groups.set(category(route),(groups.get(category(route)) ?? 0)+1);
  const list = kind ? matches.filter(r=>category(r)===kind) : matches;
  const exactCount = kind ? exact.filter(r=>category(r)===kind).length : exact.length;
  const ambiguous = exactCount > 1 || (!exactCount && list.length > 1 && list[0].label === list[1].label);
  const selected = cursor ?? (ambiguous ? -1 : 0);
  function resetList() {
    setLimit(50);
    setCursor(undefined);
    results.current?.scrollTo(0, 0);
  }
  useEffect(() => {
    if (cursor !== undefined) document.getElementById("result-" + cursor)?.scrollIntoView({ block: "nearest" });
  }, [cursor]);
  return <Dialog className="route-picker" title={msg("Поиск маршрута")} close={close}>
    <div className="sr-only" role="status" aria-atomic="true">{list.length ? <>
      {selected >= 0 ? <>{msg("Маршрут")+" "}{selected+1}{" "+msg("из")+" "}{list.length}. {list[selected].label}
        {applicationLabel(index,list[selected]) && " · "+applicationLabel(index,list[selected])}</> : <>{msg("Найдено")+" "}{list.length}{msg(". Выберите маршрут.")}</>}
    </> : msg("Маршрутов не найдено")}</div>
    <div className="search-field">
      <SearchField input={input} label={msg("Найти маршрут")} placeholder={msg("Адрес, обработчик или приложение")}
        onPaste={e=>{
          const fragment=stepFragment(e.clipboardData.getData("text/plain").trim());
          if(fragment){e.preventDefault();close();location.hash=fragment;}
        }}
        value={text} change={query => {setText(cleanSearch(query)); resetList();}}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            if (list[selected]) choose(list[selected].id);
          }
          if (["ArrowUp", "ArrowDown"].includes(e.key) && list.length) {
            e.preventDefault();
            const next = e.key === "ArrowDown" ? (selected + 1) % list.length :
              selected <= 0 ? list.length - 1 : selected - 1;
            setCursor(next);
            if (next >= limit) setLimit(next + 50);
          }
        }}/>
      <IconButton name="close" label={msg("Закрыть")} onClick={close}/>
    </div>
    {(kind || groups.size>1) && <div className="route-filters" role="group" aria-label={msg("Тип операции")}>
      {["","HTTP","GraphQL",msg("Без адреса")].map(value => (value && !groups.has(value) && kind!==value) ? null :
        <Button key={value} aria-pressed={kind===value} onClick={()=>{setKind(value);resetList();input.current?.focus();}}>
          {value || msg("Все")} <span>{value ? groups.get(value) ?? 0 : matches.length}</span></Button>)}
    </div>}
    {scoped && <div className="app-filter">
      <Select label={msg("Приложение")} value={application} onChange={e => {
        setApplication(e.target.value); resetList(); input.current?.focus();
      }}>
        <option value="">{msg("Все приложения")}</option>
        {applications.map(([id, group]) => <option key={id} value={id}>{group.name} · {group.count}</option>)}
      </Select>
      <span>{msg("Найдено")+" "}{list.length}</span>
    </div>}
    <div className="results" ref={results}>
      {exactCount > 1 && <p role="status">{msg("Этот адрес есть в нескольких вариантах. Выберите нужный.")}</p>}
      {!list.length && <p>{msg("Маршрутов не найдено. Попробуйте часть адреса.")}</p>}
      {list.slice(0, limit).map((r, i) => <Button key={r.id} id={"result-" + i} className={selected === i ? "hit" : ""}
        onClick={() => choose(r.id)}><strong>{r.label}</strong>{scoped && <b>{applicationLabel(index,r) ?? msg("Приложение неизвестно")}</b>}
        <small>{r.addressUnknown ? msg("Адрес не определён") : r.handlers.map(h => h.label).join(", ")}</small>
        {!!r.constraints?.length && <small>{r.constraints.join(" · ")}</small>}
        {r.app && <small>{r.app.file} · L{r.app.line}</small>}</Button>)}
      {list.length > limit && <Button variant="link" onClick={() => setLimit(limit + 50)}>{msg("Показать ещё")+" "}{Math.min(50, list.length - limit)}
      </Button>}
    </div>
    {!list.length && text.trim().length>=3 && <Button variant="link" className="search-source" onClick={()=>{close();searchAll(text,"source");}}>
      <Icon name="call"/>{msg("Искать в коде")}</Button>}
    {!!text.trim() && <Button variant="link" className="search-all" onClick={()=>{close();searchAll(text);}}>
      <Icon name="search"/>{msg("Искать во всей системе")}</Button>}
  </Dialog>;
}

function Code({ text }: { text: string }) {
  return <code>{text.split(/("[^"]*"|'[^']*'|\b(?:async|await|return|const|let|this|private)\b|[.(])/g)
    .map((token, i) => {
      if (i % 2 === 0) return token;
      if (token === "." || token === "(") return <span key={i} className="punct">{token}<wbr/></span>;
      return <span key={i} className={/^["']/.test(token) ? "literal" : "syntax"}>{token}</span>;
    })}</code>;
}

const explanations = {
  present: msg("Вызов возможен, только если объект или метод доступен"),
  then:msg("Условие истинно"),
  else:msg("Альтернативная ветка, условие ложно"),
  continue:msg("Только если проверка не завершила метод"),
  loop:msg("Внутри цикла, число повторов неизвестно"),
  try:msg("Исключение может обработать блок catch"),
  join:msg("После успешного завершения всех операций Promise.all"),
};

function manualStep(step:FlowStep) {
  return step.order !== "source" || step.cycle || (step.remote && step.remote.status !== "linked");
}

function AnalysisScope({steps,index,issues,select}:{
  steps:FlowStep[];index:RequestIndex;issues:string[];select:(step:number,edge:boolean)=>void;
}) {
  const gaps=useMemo(()=>{
    const points=new Map<number,string[]>();
    const seen=new Set<string>();
    steps.forEach((step,i)=>{
      const labels=[];
      if (step.unresolvedCalls?.length) labels.push(warnings.unresolved_call);
      if (step.gap) labels.push(stepName(step));
      else if ((step.kind==="call" || step.kind==="handler") && !index.methods[step.target]) {
        labels.push(msg("Метод не найден"));
      }
      if (step.remote && !["linked","external"].includes(step.remote.status)) labels.push(msg("Адресат не подтверждён"));
      if (step.cycle) labels.push(msg("Повторный вход"));
      if (step.order!=="source") labels.push(step.order==="parallel"?msg("Параллельный вызов"):msg("Порядок зависит от ветки"));
      const key=JSON.stringify([step.target,step.evidence[0].owner,step.evidence[0].lines,labels]);
      if (labels.length && !seen.has(key)) {
        points.set(i,labels);
        seen.add(key);
      }
    });
    return points;
  },[index,steps]);
  return <details className="note analysis-scope">
    <summary>{msg("Что проверить в этом запросе")}</summary>
    <p>{msg("Шаги показывают связи в исходниках. Какие ветки сработали при реальном запросе, можно узнать по трассировке.")}</p>
    {issues.map(issue=><p key={issue}>{issue==="missing_source"
      ? msg("Для части шагов недоступен код реализации. Выберите шаг ниже, чтобы увидеть причину.")
      : issue==="separate_branch" ? msg("Вызовы внутри callback и catch не включены в основной путь.")
      : issue==="limit" ? msg("Показана часть шагов. Продолжение можно загрузить под кодом.")
      : warnings[issue]+"."}</p>)}
    {!!gaps.size && <strong>{msg("Места в коде ·")+" "}{gaps.size}</strong>}
    {[...gaps].map(([i,labels])=><Button key={i} variant="link" onClick={e=>{
      const scope=e.currentTarget.closest("details");
      if (scope) {scope.open=false;scope.querySelector("summary")?.focus({preventScroll:true});}
      select(i,true);
    }}>
      <span>{msg("Шаг")+" "}{i+1} · {steps[i].label}<small>{labels.join(" · ")}</small></span><Icon name="right"/>
    </Button>)}
  </details>;
}

function Source({ index, step, edge, steps, select }: {
  index: RequestIndex; step: FlowStep; edge: boolean; steps: FlowStep[]; select: (i: number) => void;
}) {
  const [showCall, setShowCall] = useState(()=>window.history.state?.sourceCall ??
    (edge || !!step.guards?.length || step.order !== "source"));
  const changeSource=(call:boolean)=>{
    setShowCall(call);
    window.history.replaceState({...window.history.state,sourceCall:call},"");
    requestAnimationFrame(()=>ref.current?.querySelector(".current")?.scrollIntoView({block:"nearest"}));
  };
  const origin = step.evidence[0];
  const target = step.kind === "call" && !step.gap ? index.methods[step.target] : undefined;
  const method = target && !showCall ? target : index.methods[origin.owner];
  const owner = target && !showCall ? step.target : origin.owner;
  const line = target && !showCall ? step.remote?.server?.startLine ?? target.line : origin.lines[0];
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const code = ref.current;
    const current = code?.querySelector<HTMLElement>(".current");
    if (current && code) code.scrollTop = current.offsetTop - (code.clientHeight - current.offsetHeight) / 2;
  }, [line]);
  const lines = method?.code.split(/\r?\n/);
  const available = method && lines && line >= method.line && line < method.line + lines.length &&
    lines[line - method.line] !== "...";
  return <>
    {target && <Segments label={msg("Фрагмент кода")}>
      <Button aria-pressed={!showCall} onClick={() => changeSource(false)}>{msg("Реализация")}</Button>
      <Button aria-pressed={showCall} onClick={() => changeSource(true)}>{msg("Место вызова")}</Button>
    </Segments>}
    <div className="source">
      <div className="file"><Icon name="file" size={15}/><span>{method?.file ?? origin.file}</span><b> L{line}</b></div>
      {method?.code.endsWith("\n...") && <p>{msg("Конец кода не вошёл в снимок. Сверьте полный файл.")}</p>}
      {available ? <div className="code" ref={ref}>{lines.map((text, i) => {
        const n = method.line + i;
        const matches = (s:FlowStep) => s.evidence[0].owner === owner && s.evidence[0].lines[0] === n;
        const jump = matches(step) ? steps.indexOf(step) : steps.findIndex(matches);
        const content = <><span>{n}</span><Code text={text}/></>;
        const attr = { "aria-current": n === line ? true : undefined, "data-line": n, className: n === line ? "line current" : "line" };
        return jump >= 0 ? <button type="button" {...attr} key={n} onClick={() => select(jump)}>{content}</button>
          : <div {...attr} key={n}>{content}</div>;
      })}</div> : <p>{msg("Этой строки нет в сохранённом фрагменте.")}</p>}
    </div>
  </>;
}

function selectedStep(route:string, step:number):Focus {
  return {route,step,batch:step>=batchSize ? (Math.floor(step/batchSize)+1)*batchSize : undefined};
}

function readFocus(index: RequestIndex): Focus | undefined {
  const query = new URLSearchParams(location.hash.slice(1));
  const route = query.get("route");
  if (query.has("snapshot") && query.get("snapshot")!==index.snapshot) return;
  if (!route || !requestEntry(index,route)) return;
  const handler = query.get("handler") ?? undefined;
  const step = Number(query.get("step"));
  const saved=window.history.state?.batch;
  const via=query.get("via")?.split(".").map(n=>/^\d+$/.test(n)?Number(n):NaN);
  const effect=query.get("effect")==="1";
  const linkedStep=Number.isSafeInteger(step) && step>=batchSize && step<10000 ? Math.ceil((step+1)/batchSize)*batchSize : 0;
  const batch=Math.max(linkedStep,(via?.length ?? 0)+2, Number.isSafeInteger(saved) && saved>=batchSize ? saved : batchSize);
  const flow = requestFlow(index, route, batch, handler, via, effect);
  return { route, effect, via, batch, step: flow.steps[step] ? step : 0, handler: flow.steps.length || via ? handler : undefined, edge: query.has("edge") };
}
function writeFocus(focus: Focus, replace: boolean, module?:Item) {
  if (!replace) rememberCatalog();
  const params = new URLSearchParams({ route: focus.route, step: String(focus.step) });
  if (focus.handler) params.set("handler",focus.handler);
  if (focus.effect) params.set("effect","1");
  if (focus.via) params.set("via",focus.via.join("."));
  if (focus.edge) params.set("edge","1");
  const previous=new URLSearchParams(location.hash.slice(1));
  if(["route","handler","via","effect"].every(key=>previous.get(key)===params.get(key))) {
    for(const key of ["view","axis","zoom"]) if(previous.has(key)) params.set(key,previous.get(key)!);
  }
  const source=readPage();
  const origin:Origin|undefined=module ? {back:"К модулю",title:module.label} : source?.id && source.pick && (source.tab==="quality" || source.tab==="infra") ?
    {back:"К карточке",title:source.tab==="quality"?msg("Разбор риска"):msg("Инфраструктура")} :
    source?.tab==="all" && source.link && source.id ? {back:"К карточке",title:msg("Связи сервисов")} :
    source?.tab==="map" && !source.root && (source.pick || source.mode==="links") || source?.tab==="home" && source.link
      ? {back:"К связи",title:source.project ?? msg("Связи сервисов")} :
    source?.tab==="all" && source.query ? {back:source.id?"К карточке":"К результатам поиска",title:source.query} :
    source?.tab==="data" ? {back:"К таблице",title:msg("Данные")} :
    source?.tab==="flows" ? {back:source.id?"К карточке":"К списку",title:msg("API и события")} :
    source?.tab==="home" && source.mode==="clients" ? {back:"К экрану",title:source.pick?.split("#").at(-1) || msg("От экрана до данных")} :
    source?.tab==="home" || !location.hash ? {back:"К обзору",title:source?.project ?? window.__ATLAS_FLOW__?.project ?? "Atlas"} : undefined;
  const trail=trailState(origin,!source,replace);
  window.history[replace ? "replaceState" : "pushState"]({trail,batch:focus.batch}, "", "#" + params.toString());
}

function useWideScreen() {
  const [media] = useState(() => matchMedia("(max-width:1160px)"));
  const [wide,setWide] = useState(!media.matches);
  useEffect(() => {
    const update = () => setWide(!media.matches);
    media.addEventListener("change",update);
    return () => media.removeEventListener("change",update);
  },[media]);
  return wide;
}

function useRouteScope(index:RequestIndex,page?:Page) {
  const project=page?.project, app=page?.app;
  return useMemo(()=>project || app ? {...index,routes:index.routes.filter(r =>
    (!project || r.project===project) && (!app || (r.app?.id ?? "?")===app))} : index,
  [index,project,app]);
}

function Explorer({ index, initial, appearance }: {
  index: RequestIndex; initial: Focus; appearance: ReturnType<typeof useAppearance>;
}) {
  const [branch,setBranch]=useState(false);
  const [picker,setPicker]=useState<{parent?:number;branch:boolean}>();
  const [playing, setPlaying] = useState(false);
  const [search, setSearch] = useState(false);
  const [page, setPage] = useState<Page | undefined>(readPage);
  function browse(next?: Page, replace = false, origin?:Origin) {
    setPlaying(false);
    pushPage(next, replace, origin);
    setPage(next);
  }
  const [history, setHistory] = useState<Focus[]>([]);
  const [focus, setFocus] = useState(initial);
  useEffect(() => {
    function pop() {
      setBranch(false);
      setPicker(undefined);
      setPage(readPage());
      setPlaying(false);
      setFocus(readFocus(index) ?? initial);
      setSearch(false);
      setHistory([]);
    }
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [index,initial]);
  const scope = useRouteScope(index,page);
  const [customize, setCustomize] = useState(false);
  const [map, setMap] = useState(false);
  const wide = useWideScreen();
  const shortSearch=useCompactSearch();
  // Defer the initial diagram on small screens and in the catalog. Once a
  // route has been viewed, keep its camera and layout while switching panels.
  const showMap = !page && (wide || map);
  const [mountedRoute, setMountedRoute] = useState(showMap ? focus.route : undefined);
  if (showMap && mountedRoute !== focus.route) setMountedRoute(focus.route);
  const { steps, warnings: issues } = useMemo(() => requestFlow(index, focus.route, focus.batch??batchSize, focus.handler,focus.via,focus.effect), [index, focus.route, focus.handler,focus.batch,focus.via,focus.effect]);
  const unloaded=useMemo(()=>{
    if(!issues.includes("limit")) return "";
    const extra=requestFlow(index,focus.route,steps.length+batchSize,focus.handler,focus.via,focus.effect);
    return String(extra.steps.length-steps.length)+(extra.warnings.includes("limit") ? "+" : "");
  },[steps,issues,index,focus.route,focus.handler,focus.via,focus.effect]);
  const repeated=useMemo(()=>{
    const seen=new Set<string>(), duplicates=new Set<string>();
    for(const s of steps) {
      if(seen.has(s.label)) duplicates.add(s.label);
      seen.add(s.label);
    }
    return duplicates;
  },[steps]);
  const selected = focus.step;
  const step = steps[selected];
  const current = useMemo(() => requestEntry(index,focus.route)!,[index,focus.route]);
  const hasObservations=steps.some(s=>s.observations);
  const scoped = useMemo(() => index.routes.some(r => r.app?.id !== current.app?.id),[index,current]);
  const background=current.trigger;
  const [method,path]=background ? [background.type==="grpc" ? "gRPC" : kinds[background.type],current.label] : current.label.split(/ (.*)/);
  const pathLabel=background ? msg("Путь обработки") : msg("Путь запроса");
  const list = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const last = selected >= steps.length - 1;
  const nextParent = steps[selected+1]?.parent;
  const decision = !last && steps[selected+1] && manualStep(steps[selected+1]);
  const canPlay = steps.length > 1 && !decision;
  const choices=useMemo(()=>{
    const group=requestChoices(steps,selected);
    return group.length ? group : requestChoices(steps,selected+1);
  },[steps,selected]);
  const parallel=choices[0]?.kind==="parallel";
  const chooseBranch=choices.length ? ()=>{
    setPlaying(false);
    setBranch(true);
  } : undefined;

  function extend() {
    setPlaying(false);
    const next={...focus,batch:(focus.batch??batchSize)+batchSize};
    setFocus(next);
    writeFocus(next,true);
  }
  function findStep(parent?:number) {
    setPlaying(false);
    setPicker({parent,branch:!!document.querySelector(".canvas[data-view=branch]")});
  }
  function select(i: number, edge = false) {
    if (!steps[i]) return;
    setPlaying(false);
    const next = { ...focus, step: i, edge };
    setFocus(next);
    writeFocus(next, true);
  }
  function go(next: Focus,module?:Item) {
    setPage(undefined);
    writeFocus(next, false,module);
    setHistory(h => [...h, focus]);
    setFocus(next);
    setPlaying(false);
    setSearch(false);
    requestAnimationFrame(() => trigger.current?.focus());
  }
  function back() {
    if (!history.length) return;
    setPlaying(false);
    setFocus(history[history.length - 1]);
    writeFocus(history[history.length - 1], true);
    setHistory(h => h.slice(0, -1));
  }
  function open() {
    setPlaying(false);
    if(!scope.routes.length || (background && !page)) {
      browse({tab:"flows",project:current.project},false,{back:"К разбору",title:current.label});
      return;
    }
    setSearch(true);
  }

  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>('[aria-current="step"]');
    el?.scrollIntoView({ block: "nearest" });
    if (detail.current) {
      const panel = detail.current;
      panel.scrollTop = 0;
      const current = panel.querySelector(".current")?.getBoundingClientRect();
      // Show the reason for a missing implementation or a provider binding before the excerpt.
      if (selected!==0 && current && !step?.gap && !step?.binding && (!map || wide)) panel.scrollTop = Math.max(0, current.bottom - panel.getBoundingClientRect().bottom + 8);
      // At high zoom the step list and detail share the page scroll. A reused
      // keyboard control (e.g. “Показать шаг”) must remain in view after selection.
      const active=document.activeElement;
      if (active instanceof HTMLElement && panel.contains(active) && active.matches(":focus-visible")) {
        active.scrollIntoView({block:"nearest",inline:"nearest"});
      }
    }
  }, [focus, map, wide, selected, step?.gap, step?.binding]);
  useEffect(() => {
    if (!playing || last || decision) return;
    const timer = setTimeout(() => {
      const next = { ...focus, step: selected + 1, edge: false };
      setFocus(next);
      writeFocus(next, true);
      if (selected + 2 === steps.length || manualStep(steps[selected + 2])) setPlaying(false);
    }, 1900);
    return () => clearTimeout(timer);
  }, [playing, last, decision, focus, selected, steps]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (picker || branch || search || customize || page || e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); open(); }
      if (e.key === "Escape") { if (playing) setPlaying(false); else back(); }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.target instanceof HTMLElement && e.target.closest("input,textarea,select,[contenteditable=true]")) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key==="Home" || e.key==="End") {
        e.preventDefault();
        const next = e.key==="Home" ? 0 : e.key==="End" ? steps.length-1 :
          selected + (e.key === "ArrowDown" ? 1 : -1);
        select(next);
        if (list.current?.contains(document.activeElement)) {
          list.current.querySelectorAll("button")[next]?.focus();
        }
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const trail=!page && readTrail();
  const [heading, description] = step ? describe(step) : [msg("Путь не определён"), ""];
  return <>
    <header>
      <a href="./index.html" aria-label={msg("Atlas · Обзор проекта")}><svg width="29" height="29" viewBox="0 0 30 30" aria-hidden>
        <path fill="var(--brand)" d="M2 26 14 3h4l-4 10-6 13z"/><path fill="currentColor" d="m18 8 10 18h-6l-2-4H11l3-5h4l-3-4z"/>
      </svg>Atlas</a>
      <span className="project" title={index.project}>{index.project}</span>
      <Button className="catalog-trigger appearance-trigger" onClick={() => browse({tab:"home",project:trail && trail.back==="К обзору" && index.workspace?.projects.some(p=>p.id===trail.title) ? trail.title : undefined})} aria-label={msg("Обзор системы")} title={msg("Обзор системы")}><Icon name="map"/><span>{msg("Обзор")}</span></Button>
      <Button className="search" ref={trigger} onClick={open} aria-label={background ? msg("API и события") : msg("Поиск маршрута")}><Icon name="search"/><span>{shortSearch ? msg("Поиск") : background ? msg("API и события") : msg("Найти маршрут")}</span><SearchShortcut/></Button>
      <LanguageButton/>
      <IconButton className="appearance-trigger" name="palette" label={msg("Оформление")} aria-haspopup="dialog"
        onClick={() => { setPlaying(false); setCustomize(true); }}/>
      <a className="overview" href="./index.html#tab=code&mode=files">{msg("Файлы проекта ↗")}</a>
    </header>
    {!page && history.length>0 && steps[1]?.rule==="grpc.factory" && history.at(-1)?.route!==focus.route ?
      <div className="context-trail">
        <Button variant="link" onClick={back}><Icon name="left"/>{msg("К месту вызова")}</Button>
        <span>{msg("Возможный обработчик")}</span><Icon name="right"/><strong>{current.label}</strong>
      </div> : focus.via && !page && !(focus.effect && trail && !history.length) ? <div className="context-trail">
      <Button variant="link" onClick={()=>go({route:focus.route,handler:focus.handler,step:0,batch:focus.batch})}>
        <Icon name="left"/>{msg("К основному пути")}</Button>
      <span>{focus.effect ? msg("Путь к действию") : background ? msg("Возможная ветка") : msg("Возможная ветка запроса")}</span><Icon name="right"/><strong className="branch-label">{steps[focus.via.length+1]?.label}</strong>
    </div> : trail && trail.back!=="К обзору" && <div className="context-trail">
      <Button variant="link" onClick={()=>returnToOrigin(trail)}><Icon name="left"/>{msg(trail.back)}</Button>
      <span>{trail.title}</span><Icon name="right"/><strong>{focus.effect ? msg("Путь к действию") : pathLabel}</strong></div>}
    {customize && <Appearance {...appearance} close={() => setCustomize(false)}/>}
    {page && <CatalogDialog customize={()=>setCustomize(true)} page={page} index={index} move={browse} close={() => browse(undefined)}
      search={scope.routes.length ? open : undefined} choose={(route,step,module,handler,via)=>go({...selectedStep(route,step),handler,via,effect:!!via},module)}/>}
    {picker && <StepPicker index={index} follow={via=>{
      setPicker(undefined);
      go({route:focus.route,handler:focus.handler,step:via.length+1,via,effect:true,batch:Math.max(batchSize,via.length+2)});
    }} open={(id,line)=>{
      setPicker(undefined);
      browse({tab:"all",id,line:String(line)},false,{back:"К разбору запроса",title:current.label});
    }} hidden={picker.branch ?
      steps.length-branchView(steps,selected).visible.length : 0} {...{steps,selected,extend,unloaded}} more={issues.includes("limit")} parent={picker.parent}
      close={()=>setPicker(undefined)} choose={i=>{setPicker(undefined);select(i);}}/>}
    {branch && <Dialog className="branch-dialog" title={msg("Выбор шага")} close={()=>setBranch(false)}>
      <div className="appearance-title">
        <h2>{parallel?msg("Параллельные вызовы"):msg("Выбор ветки")}</h2>
        <IconButton name="close" label={msg("Закрыть выбор")} onClick={()=>setBranch(false)}/>
      </div>
      <p>{parallel?msg("Одна группа Promise.all. Порядок завершения неизвестен."):msg("Откройте вызов для одного из исходов условия. Фактический исход неизвестен.")}</p>
      {choices.map(c=>{
        const action=steps[c.index];
        return <Button key={c.index} aria-current={selected===c.index} onClick={()=>{
          setBranch(false);
          select(c.index,true);
        }}>
          <b>{c.kind==="parallel"?"∥":c.kind==="then"?msg("Да"):msg("Нет")}</b>
          <span><strong>{title(action)}</strong>
            <small>{msg("Шаг")+" "}{c.index+1} · {action.evidence[0].file} · L{action.evidence[0].lines[0]}</small></span>
          <Icon name={selected===c.index?"check":"right"}/>
        </Button>;
      })}
    </Dialog>}
    {search && <Search index={scope} searchAll={(query,mode)=>browse({tab:"all",query,mode},false,{back:"К разбору",title:current.label})} choose={route => go({ route, step: 0 })} close={() => setSearch(false)}/>}
    <nav aria-label={pathLabel}>
      {history.length > 0 && <IconButton name="back" label={msg("Назад к предыдущему пути")} onClick={back}/>}
      <Button className="route" onClick={()=>background?browse({tab:background.type==="grpc" ? "code" : "flows",id:current.id},false,{back:"К разбору",title:current.label}):open()} title={current.label}>
        <b>{method}</b><strong>{path}</strong>
        {!background && scoped && <small title={current.app?.file ?? msg("Приложение неизвестно")}>{applicationLabel(index,current) ?? msg("Не определено")}</small>}
        <Icon name="search" size={15}/>
      </Button>
      {focus.handler && current.handlers.length>1 && <Button variant="link" className="variants" onClick={() => go({ route: focus.route, step: 0 })}>{msg("Обработчики ·")+" "}{current.handlers.length}</Button>}
      <div className="transport">
        {steps.length>1 && <Button variant="outline" className="jump-step" aria-haspopup="dialog" aria-label={msg("Найти шаг")}
          title={msg("Найти шаг по номеру, методу или файлу")} onClick={()=>findStep()}>
          <Icon name="search" size={15}/><strong>{msg("Шаг")+" "}</strong>{selected+1} / {steps.length}{issues.includes("limit") && "+"}
        </Button>}
        <span className={steps.length>1?"sr-only":undefined} role="status" aria-atomic="true">{msg("Шаг")+" "}{step ? selected + 1 : 0}{" "+msg("из")+" "}{steps.length}{issues.includes("limit") && "+"}
          {step && <span className="sr-only">. {stepName(step)}. {title(step)}. {step.inferred && (msg("Предположение.")+" ")}{step.evidence[0].file}{msg(", строка")+" "}{step.evidence[0].lines[0]}{step.cycle && (". "+msg("Повторный вызов. Раскрытие цикла остановлено."))}</span>}
        </span>
        <IconButton name="left" variant="outline" label={msg("Предыдущий шаг")} disabled={!selected} onClick={() => select(selected - 1)}/>
        <IconButton name="right" variant="outline" label={msg("Следующий шаг")} disabled={last} onClick={() => select(selected + 1)}/>
        <Button variant="primary" className="play" disabled={!canPlay} onClick={() => {
          if (!playing && last) select(0);
          setPlaying(!playing);
        }}><Icon name={playing ? "pause" : "play"}/>{playing ? msg("Пауза") : msg("Пройти")}</Button>
        {step && <Button variant="outline" className="toggle" onClick={() => setMap(!map)}><Icon name={map ? "list" : "map"}/>{map ? msg("Шаги") : msg("Карта")}</Button>}
      </div>
    </nav>
    {step ? <main className={map ? "show-map" : ""}>
      <div className="rail">
        <h3><Icon name="list"/>{focus.effect ? msg("Путь к действию") : steps.length>7 && !background ? msg("Все шаги запроса") : pathLabel}</h3>
        <div ref={list} className="steps" data-tree={steps.length>7} data-effect={!!focus.effect}>
          {steps.map((s, i) => <Button key={s.id} tabIndex={steps.length>7 && i!==selected ? -1 : undefined} aria-current={i === selected ? "step" : undefined} onClick={() => select(i)}>
            <b>{i+1}</b>
            <span><small>{stepName(s)}{s.inferred && (" "+msg("· предположение"))}
              {steps.length>7 && s.parent!==undefined && (" "+msg("· из шага")+" ")+(s.parent+1)}
              {repeated.has(s.label) && " · L"+s.evidence[0].lines[0]}
              {s.order === "unknown" ? (" "+msg("· порядок неизвестен")) : s.order === "parallel" ? (" "+msg("· параллельно")) : ""}</small><strong>{title(s)}</strong>
              {hasObservations && i>0 && <small className="step-proof">{s.pathObservations ?
                msg("Прослежено от входа") : s.observations ? msg("Только отдельный вызов") : msg("По коду")}</small>}
            </span>
          </Button>)}
        </div>
        <footer><div><i/>{msg("Видно в коде")}</div><div><i className="dashed"/>{msg("Предположение")}</div>
          <p>{msg("Номера показывают шаги разбора. При запуске могут сработать разные ветки.")}</p>
        </footer>
      </div>
      {mountedRoute === focus.route && <Graphic className="canvas" label={msg("К шагам запроса")} onRead={()=>{
        setMap(false);
        requestAnimationFrame(()=>list.current?.querySelector<HTMLButtonElement>("[aria-current]")?.focus());
      }}>
        <FlowMap key={focus.route+":"+focus.via?.join(".")} steps={steps} selected={selected} select={select} choices={chooseBranch} repeated={repeated}
          openChildren={()=>findStep(selected)} more={issues.includes("limit")}/>
      </Graphic>}
      <aside ref={detail} aria-label={msg("Обоснование")}>
        {selected===0 && <strong className="mobile-route-name">{current.label}</strong>}
        <div className="eyebrow">{msg("Шаг")+" "}{selected + 1} · {stepName(step)}</div>
        <h2>{selected===0 ? focus.effect ? msg("Путь к действию") : background ? msg("Как работает обработчик") : msg("Как обрабатывается запрос") : heading}</h2>
        {selected!==0 && <p>{description}</p>}
        {selected!==0 && <Button variant="link" onClick={()=>select(0)}><Icon name="back"/>{background ? msg("К началу") : msg("К сводке запроса")}</Button>}
        {selected===0 && !focus.via && !!index.clients?.length && <ClientCallers index={index} entries={new Set([focus.route])} move={page=>browse(page,false,{back:"К разбору запроса",title:current.label})}/>}
        {selected===0 && <RequestSummary unloaded={unloaded} key={"summary:"+focus.route+":"+focus.via?.join(".")}
          trigger={background} inspect={route=>go({route,step:0})} effect={focus.effect} main={()=>go({route:focus.route,handler:focus.handler,step:0})}
          via={focus.via} follow={(via,effect,atCall)=>go({route:focus.route,handler:focus.handler,step:atCall?via.length+1:0,via,effect,batch:Math.max(batchSize,via.length+2)})} {...{steps,index,select,extend}} more={issues.includes("limit")}
          open={(id,line)=>browse({tab:"all",id,line:String(line)},false,{back:"К разбору запроса",title:current.label})}/>}
        {step.unresolvedCalls?.map((gap,i)=><div key={i} className="branch-note" role="note">
          <b>L{gap.line}</b> {gap.expression}
          <p>{gap.reason==="dynamic" ? msg("Имя метода определяется во время выполнения. Проверьте значение ключа.") :
            msg("Получатель вызова может меняться. Проверьте присваивание и привязку метода.")}</p>
          <Button variant="link" onClick={()=>browse({tab:"all",id:step.target,line:String(gap.line)},false,{back:"К разбору запроса",title:current.label})}>{msg("Код")} · L{gap.line}</Button>
        </div>)}
        {step.conditionalRegistration && <div className="remote" role="note">
          <b>{msg("Подключается по условию")}</b>
          <p>{msg("Проверьте регистрацию обработчика в модуле и журнал запуска для выбранного окружения.")}</p>
          {step.registrationSites?.map(({file,line})=><p key={file+":"+line}>{file} · L{line}</p>)}
        </div>}
        {step.binding && <div className="method-origin" role="note" aria-label={msg("Привязка NestJS")}>
          <Icon name="path" size={15}/><span>{step.binding.token===step.binding.implementation
            ? (step.binding.strategy==="useFactory" ? (msg("Фабрика создаёт")+" ") : (msg("Зарегистрирован класс")+" ")) + step.binding.implementation
            : step.binding.token+" → "+step.binding.implementation}
            <small>{step.binding.strategy} · {step.binding.file} · L{step.binding.startLine}</small></span>
        </div>}
        {step.gap?.file && <div className="method-origin">
          <Icon name="file" size={15}/><span>{step.gap.kind==="external" ? msg("Импорт") : step.gap.kind==="preview" ? msg("Реализация") : msg("Объявление")}
            <small>{step.gap.file} · L{step.gap.startLine}</small></span>
        </div>}
        <Badge inferred={step.inferred}>
          {step.remote?.automatic || step.rule==="grpc.inferred" || step.rule==="grpc.factory" ? msg("Найдено автоматически по коду") :
            step.inferred ? (msg("≈ По правилу")+" ") + step.rule : <><Icon name="check" size={14}/> {step.gap && step.kind==="call" ? msg("Видно место вызова") : msg("Видно в коде")}</>}
        </Badge>
        {!!issues.length && <AnalysisScope key={focus.route} {...{steps,index,issues,select}}/>}
        {step.order === "parallel" && <p className="note">{msg("Параллельная группа. Порядок завершения неизвестен.")}</p>}
        {step.guards?.map((g,i)=><p className="branch-note" key={i}><b>L{g.line}</b> {explanations[g.kind]}</p>)}
        {step.cycle && <p className="note">{msg("Повторный вызов. Раскрытие цикла остановлено.")}</p>}
        {decision && <div className="branch-stop" role="status">
          {nextParent!==selected && nextParent!==undefined ? <>
            <b>{msg("Дальше в списке другая ветка")}</b>
            <p>{msg("Шаг")+" "}{selected+2}{" "+msg("относится к шагу")+" "}{nextParent+1}{msg(". Порядок выполнения неизвестен.")}</p>
          </> : <>
            <b>{msg("Дальше нужен выбор шага")}</b>
            <p>{msg("Автопроход остановлен. Порядок выполнения не подтверждён.")}</p>
          </>}
          <Button variant="link" onClick={()=>select(selected+1,true)}>{msg("Показать шаг")+" "}{selected+2}<Icon name="right"/></Button>
        </div>}
        {chooseBranch && <Button variant="outline" className="branch-choices" aria-haspopup="dialog" onClick={chooseBranch}>
          <Icon name="path"/>{parallel?msg("Параллельные вызовы"):msg("Выбрать ветку")} · {choices.length}<Icon name="right"/>
        </Button>}
        <Source key={step.id + String(focus.edge)} index={index} step={step} steps={steps} edge={!!focus.edge} select={select}/>
        {step.subscriptions?.length ? <div className="remote">
          <b>{msg("Подписки по конфигурации")}</b>
          <p>{msg("Факт доставки по коду определить нельзя.")}</p>
          {step.subscriptions.map(id => {
            const sub = index.workspace?.links.find(l => l.id === id);
            return sub && <Button key={id} variant="link" onClick={() => browse({tab:"home",link:id})}>
              {sub.destination} · {sub.channel?.group} <Icon name="right"/></Button>;
          })}
        </div> : null}
        {step.pathObservations && <p className="observed-path">{msg("Сколько раз дошли от входа до шага")} · {step.pathObservations}</p>}
        {step.observations && !step.pathObservations && <p>{msg("Связь наблюдалась отдельно. Цепочка от этого входа не подтверждена.")}</p>}
        {step.observations && <p>{msg("Наблюдений связи при выполнении ·")+" "}{step.observations}</p>}
        {step.remote?.observations && !step.observations && <p>{msg("Наблюдений суммарно по всем местам вызова ·")+" "}{step.remote.observations}</p>}
        {step.rule==="http-boundary" && <p className="remote">{msg("Atlas нашёл вызов, но не смог определить адрес или параметры. Откройте строку вызова, чтобы проверить их.")}</p>}
        {step.remote && <div className="remote">
          <b>{step.remote.applications ? serviceTitle(step.remote) : step.remote.source+" → "+(step.remote.destination ?? msg("Неизвестно"))}</b>
          {step.remote.automatic && <p>{msg("Получатель")} · {step.label}</p>}
          {step.remote.endpoint && <p>{msg("Схема GraphQL ·")+" "}{step.remote.client}{step.remote.endpoint}</p>}
          {step.remote.rewrite && <p>{msg("На сервере после замены префикса ·")+" "}{step.remote.rewrite.path}</p>}
          <AddressSource link={step.remote} open={line=>browse({tab:"all",id:step.remote?.caller,line:String(line)})}/>
          <ReviewReason link={step.remote}/>
          {step.remote.status!=="linked" && step.remote.protocol==="grpc" && <>
            {!step.remote.review?.deployment && <p>{msg("В снимке нет подтверждённого обработчика gRPC. Проверьте, включены ли исходники сервера, и сверьте пакет, сервис и метод. Совпадения имени недостаточно.")}</p>}
            {step.remote.reason!=="shared_sender" && step.remote.review && step.remote.review.from.length>1 && <p>{msg("Этот код вызывают несколько приложений. Проверьте адрес клиента отдельно для каждого приложения.")}</p>}
            {!!step.remote.review?.possibleEntries.length && <div className="contract-candidates rpc-review">
              <strong>{msg("Возможные обработчики")}</strong>
              {step.remote.review.importHint && <p>{msg("Клиент и контроллер импортируют один модуль, совпало имя метода. Проверьте регистрацию gRPC и адрес сервера.")} <code>{step.remote.review.importHint}</code></p>}
              {step.remote.review.possibleEntries.map(id=>{
                const method=index.reviewMethods?.[id];
                const factory=step.remote?.review?.factories;
                if(method && factory?.servers[id])return <div key={id}>
                  <p>{msg("У клиента и сервера совпала операция. Адрес и совместимость схем не подтверждены.")}</p>
                  <ProtoComparison link={step.remote} id={id}/>
                  <small>{msg("Клиент")} · {factory.client} → {msg("Сервер")} · {factory.servers[id]}</small>
                  <Button variant="outline" onClick={()=>go({route:id,step:1})}><span>{method.label}
                    <small>{method.file} · L{method.line}</small></span><Icon name="right"/></Button>
                </div>;
                return method && <Button key={id} variant="outline" onClick={()=>browse({tab:"all",id,line:String(method.line)},false,{back:"К разбору запроса",title:current.label})}>
                  <span>{method.label}<small>{method.file} · L{method.line}</small></span><Icon name="right"/>
                </Button>;
              })}
            </div>}
            {matchingContracts(index,step.remote).map(c=><div className="contract-candidates" key={c.id}>
              <strong>{msg("Похожие контракты gRPC")}</strong>
              <Button variant="link" onClick={()=>browse({tab:"flows",id:c.id},false,{back:"К разбору запроса",title:current.label})}>
                {c.name}<small>{c.file} · L{c.line}</small>
              </Button>
              <p>{msg("Совпали сервис и метод. Для продолжения добавьте проект с серверной реализацией и проверьте привязку клиента.")}</p>
            </div>)}
            <Button variant="link" onClick={()=>browse({tab:"all",query:step.remote?.operation.split(/[./]/).pop()},false,{back:"К разбору",title:current.label})}>
              {msg("Найти метод в других проектах")}</Button>
          </>}
          {step.remote.contract && <Button variant="link" onClick={() => browse({tab:"flows",id:step.remote?.contract?.id})}>
            {step.remote.contract.file} · L{step.remote.contract.startLine} · {(step.remote.automatic || step.remote.contract.comparison==="client_only" ? step.remote.contract.packageVersion : step.remote.contract.version) ?? msg("версия неизвестна")}
          </Button>}
          <ContractVersion contract={step.remote.contract}/>
          <Button variant="link" onClick={() => browse({tab:"home",link:step.remote?.id},false,{back:"К разбору",title:current.label})}>{msg("Связи сервисов")+" "}<Icon name="right"/></Button>
        </div>}
        {step.condition && <p className="note">{msg("Этот шаг доступен, если завершится без ошибки вызов")+" "}{step.condition}.</p>}
        {!!current.constraints?.length && <p>{msg("Условия маршрута ·")+" "}{current.constraints.join(" · ")}</p>}
        {current.contractCandidate && <div className="remote">
          <b>{msg("Адрес не подтверждён")}</b>
          <p>{msg("В исходниках")+" "}{current.contractCandidate.provider}{" "+msg("версии")+" "}{current.contractCandidate.version}{" "+msg("найден")+" "}{current.contractCandidate.label}.</p>
          <p>{current.contractCandidate.source.file} · L{current.contractCandidate.source.startLine}</p>
          <Button variant="link" onClick={() => browse({tab:"home"})}>{msg("Сверить версии")+" "}<Icon name="right"/></Button>
        </div>}
        {current.contractSource && <p>{msg("Контракт ·")+" "}{current.contractSource.file} · L{current.contractSource.startLine}</p>}
        {issues.includes("limit") && <Button variant="outline" onClick={extend}>{msg("Показаны первые")+" "}{steps.length}{" "+msg("шагов · Загрузить ещё")}</Button>}
        <StepLink key={focus.route+":"+focus.via?.join(".")+":"+selected} snapshot={index.snapshot}/>
        {step.parent !== undefined && <Button variant="link" className="parent" onClick={() => select(step.parent!)}><Icon name="back"/>{msg("К шагу")+" "}{step.parent + 1} · {title(steps[step.parent])}</Button>}
        {["read", "write"].includes(step.kind) && <>
          {step.fields && <p className="note">{fieldText(step.fields)}</p>}
          <Button variant="link" onClick={()=>browse({tab:"data",root:step.target,section:"code",access:step.kind})}>
            <Icon name="read"/>{msg("Открыть таблицу")+" "}{step.label}<Icon name="right"/>
          </Button>
          {!!index.insertMigrations?.[step.target] && <Button variant="link" onClick={()=>browse(
            {tab:"data",mode:"migrations",root:step.target,status:"insert",direction:"desc"},false,
            {back:"К разбору запроса",title:current.label})}>
            <Icon name="history"/>{msg("Какие миграции добавляют записи")} · {index.insertMigrations[step.target]}<Icon name="right"/>
          </Button>}
          <TableRequests key={step.id} index={index} table={step.target} choose={(route,n,_,handler,via)=>go({...selectedStep(route,n),handler,via,effect:!!via})}/>
        </>}
        <Button variant="link" className="show-object" onClick={() => browse({tab:"all",id:step.target})}>{msg("Связи и влияние")+" "}<Icon name="right"/></Button>
      </aside>
    </main> : <section className="empty">
      <h2>{issues.map(w => warnings[w]).join(". ")}</h2>
      {current.handlers.length > 1 && <>
        <p>{msg("Выберите метод по файлу. Привязка к приложению пока неизвестна.")}</p>
        {current.handlers.map(h => <Button variant="outline" className="candidate" key={h.target}
          onClick={() => go({ route: current.id, handler: h.target, step: 1 })}>
          <strong>{h.label}</strong><small>{h.site.file} · L{h.site.startLine}</small>
        </Button>)}
      </>}
      <Button onClick={open}>{msg("Выбрать другой маршрут")}</Button>
    </section>}
  </>;
}

// An empty URL represents the system, even when the snapshot has HTTP routes.
// Only mount the explorer after an explicit choice or a valid deep link.
function Viewer({ index }: { index: RequestIndex }) {
  const [route, setRoute] = useState(() => readFocus(index));
  const [page, setPage] = useState<Page>(() => readPage() ?? {tab:"home"});
  const [customize,setCustomize] = useState(false);
  const [search,setSearch] = useState(false);
  const appearance = useAppearance(index.project);
  function move(next: Page, replace = false, origin?:Origin) {
    pushPage(next, replace, origin);
    setPage(next);
  }
  function choose(id:string,step:number,module?:Item,handler?:string,via?:number[]) {
    if (!requestEntry(index,id)) return;
    const next={...selectedStep(id,step),handler,via,effect:!!via};
    writeFocus(next,false,module);
    setSearch(false);
    setRoute(next);
  }
  useEffect(() => {
    function pop() {
      const next=readFocus(index);
      setRoute(previous=>previous && next ? previous : next);
      setPage(readPage() ?? {tab:"home"});
      setSearch(false);
      setCustomize(false);
    }
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [index]);
  const scope=useRouteScope(index,page);
  const shared=new URLSearchParams(location.hash.slice(1));
  if(!route && shared.has("snapshot") && (shared.get("snapshot")!==index.snapshot || shared.has("route")))
    return <section className="empty"><h1>{msg("Ссылка относится к другому снимку или недоступному запросу.")}</h1>
      <a href="./index.html">{msg("Обзор проекта")}</a></section>;
  if (route) return <Explorer index={index} initial={route} appearance={appearance}/>;
  return <>
    <CatalogDialog index={index} page={page} move={move} choose={choose}
      search={scope.routes.length ? ()=>setSearch(true) : undefined} customize={()=>setCustomize(true)}/>
    {search && <Search index={scope} searchAll={(query,mode)=>move({tab:"all",query,mode})} choose={id=>choose(id,0)} close={()=>setSearch(false)}/>}
    {customize && <Appearance {...appearance} close={()=>setCustomize(false)}/>}
  </>;
}

const index = window.__ATLAS_FLOW__;
createRoot(document.getElementById("root")!).render(index
  ? <Viewer index={index}/>
  : <section className="empty"><h1>{msg("Не удалось прочитать данные")}</h1>
    <p>{msg("Повторите atlas scan и откройте index.html из папки viewer.")}</p>
    <a href="./index.html">{msg("Обзор проекта")}</a></section>);
