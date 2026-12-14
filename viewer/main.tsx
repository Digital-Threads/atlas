import { ContractVersion } from "./link-facts";
import { rememberCatalog } from "./history";
import { Graphic } from "./graphic";
import { reasons } from "./labels";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { matchRequestRoutes, requestChoices, requestFlow, type FlowStep, type RequestIndex } from "../src/core/request-flow";
import { FlowMap } from "./map";
import { Icon } from "./icon";
import { describe, names, stepName, title } from "./scene";
import "@xyflow/react/dist/style.css";
import { Badge, Button, Dialog, IconButton, Segments, Select } from "./ui";
import { Appearance, useAppearance } from "./appearance";
import { CatalogDialog, readPage, pushPage, type Page } from "./catalog";
import "./ui.css";
import "./style.css";

declare global {
  interface Window { __ATLAS_FLOW__?: RequestIndex }
}

type Focus = { route: string; step: number; edge?: boolean; handler?: string };
const warnings: Record<string, string> = {
  missing_source: "Нет исходника одного из методов", order: "Порядок части вызовов неизвестен",
  cycle: "Повторный вход в метод", separate_branch: "Вложенные обработчики пропущены",
  limit: "Достигнут лимит шагов", multiple_handlers: "У адреса несколько обработчиков",
  missing_handler: "Обработчик не найден", missing_route: "Маршрут не найден",
  unknown_prefix: "Глобальный префикс не определён",
  unknown_address: "Адрес не определён",
  remote_gap: "Межсервисный переход не подтверждён",
  unknown_constraint: "Версия или хост не определены",
  unknown_application: "Не удалось связать контроллер с запуском приложения",
};

function Search({ index, choose, close }: { index: RequestIndex; choose: (id: string) => void; close: () => void }) {
  const [text, setText] = useState("");
  const [cursor, setCursor] = useState<number>();
  const [application, setApplication] = useState("");
  const [limit, setLimit] = useState(50);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const applications = useMemo(() => {
    const groups = new Map<string, { name: string; count: number }>();
    for (const route of index.routes) {
      const id = route.app?.id ?? "?";
      const group = groups.get(id) ?? { name: route.app?.name ?? "Не определено", count: 0 };
      group.count++;
      groups.set(id, group);
    }
    return [...groups].sort(([, a], [, b]) => a.name.localeCompare(b.name));
  }, [index]);
  const scoped = applications.length > 1;
  const { exact, related } = useMemo(() =>
    matchRequestRoutes(index, text, application === "?" ? null : application || undefined), [index, text, application]);
  const list = [...exact, ...related];
  const ambiguous = exact.length > 1 || (!exact.length && list.length > 1 && list[0].label === list[1].label);
  const selected = cursor ?? (ambiguous ? -1 : 0);
  function resetList() {
    setLimit(50);
    setCursor(undefined);
    results.current?.scrollTo(0, 0);
  }
  useEffect(() => {
    if (cursor !== undefined) document.getElementById("result-" + cursor)?.scrollIntoView({ block: "nearest" });
  }, [cursor]);
  return <Dialog title="Поиск маршрута" close={close}>
    <div className="sr-only" role="status" aria-atomic="true">{list.length ? <>
      {selected >= 0 ? <>Маршрут {selected+1} из {list.length}. {list[selected].label}
        {list[selected].app?.name && " · "+list[selected].app?.name}</> : <>Найдено {list.length}. Выберите маршрут.</>}
    </> : "Маршрутов не найдено"}</div>
    <div className="search-field"><Icon name="search"/>
      <input ref={input} type="search" data-initial-focus aria-label="Найти маршрут" placeholder="Адрес, обработчик или приложение"
        value={text} onChange={e => { setText(e.target.value); resetList(); }}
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
      <IconButton name="close" label="Закрыть" onClick={close}/>
    </div>
    {scoped && <div className="app-filter">
      <Select label="Приложение" value={application} onChange={e => {
        setApplication(e.target.value); resetList(); input.current?.focus();
      }}>
        <option value="">Все приложения</option>
        {applications.map(([id, group]) => <option key={id} value={id}>{group.name} · {group.count}</option>)}
      </Select>
      <span>Найдено {list.length}</span>
    </div>}
    <div className="results" ref={results}>
      {exact.length > 1 && <p role="status">Этот адрес есть в нескольких вариантах. Выберите нужный.</p>}
      {!list.length && <p>Маршрутов не найдено. Попробуйте часть адреса.</p>}
      {list.slice(0, limit).map((r, i) => <Button key={r.id} id={"result-" + i} className={selected === i ? "hit" : ""}
        onClick={() => choose(r.id)}><strong>{r.label}</strong>{scoped && <b>{r.app?.name ?? "Приложение неизвестно"}</b>}
        <small>{r.addressUnknown ? "Адрес не определён" : r.handlers.map(h => h.label).join(", ")}</small>
        {!!r.constraints?.length && <small>{r.constraints.join(" · ")}</small>}
        {r.app && <small>{r.app.file} · L{r.app.line}</small>}</Button>)}
      {list.length > limit && <Button variant="link" onClick={() => setLimit(limit + 50)}>
        Показать ещё {Math.min(50, list.length - limit)}
      </Button>}
    </div>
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
  then:"Условие истинно",
  else:"Альтернативная ветка, условие ложно",
  continue:"Только если проверка не завершила метод",
  loop:"Внутри цикла, число повторов неизвестно",
  try:"Исключение может обработать блок catch",
  join:"После успешного завершения всех операций Promise.all",
};

function manualStep(step:FlowStep) {
  return step.order !== "source" || step.cycle || (step.remote && step.remote.status !== "linked");
}

function Source({ index, step, edge, steps, select }: {
  index: RequestIndex; step: FlowStep; edge: boolean; steps: FlowStep[]; select: (i: number) => void;
}) {
  const [showCall, setShowCall] = useState(()=>window.history.state?.sourceCall ??
    (edge || !!step.guards?.length || step.order !== "source"));
  const changeSource=(call:boolean)=>{
    setShowCall(call);
    window.history.replaceState({...window.history.state,sourceCall:call},"");
  };
  const origin = step.evidence[0];
  const target = step.kind === "call" ? index.methods[step.target] : undefined;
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
    {target && <Segments label="Фрагмент кода">
      <Button aria-pressed={!showCall} onClick={() => changeSource(false)}>Реализация</Button>
      <Button aria-pressed={showCall} onClick={() => changeSource(true)}>Место вызова</Button>
    </Segments>}
    <div className="source">
      <div className="file"><Icon name="file" size={15}/><span>{method?.file ?? origin.file}</span><b> L{line}</b></div>
      {available ? <div className="code" ref={ref}>{lines.map((text, i) => {
        const n = method.line + i;
        const matches = (s:FlowStep) => s.evidence[0].owner === owner && s.evidence[0].lines[0] === n;
        const jump = matches(step) ? steps.indexOf(step) : steps.findIndex(matches);
        const content = <><span>{n}</span><Code text={text}/></>;
        const attr = { "aria-current": n === line ? true : undefined, "data-line": n, className: n === line ? "line current" : "line" };
        return jump >= 0 ? <button type="button" {...attr} key={n} onClick={() => select(jump)}>{content}</button>
          : <div {...attr} key={n}>{content}</div>;
      })}</div> : <p>Этой строки нет в сохранённом фрагменте.</p>}
    </div>
  </>;
}

function Impact({ index, table, go }: { index: RequestIndex; table: string; go: (focus: Focus) => void }) {
  const [filter, setFilter] = useState<"read" | "write">();
  const hits = useMemo(() => index.routes.flatMap(route => {
    const { steps } = requestFlow(index, route.id);
    return steps.flatMap((s, i) => s.target === table && ["read", "write"].includes(s.kind)
      ? [{ kind: s.kind, route, step: i }] : []);
  }), [index, table]);
  return <section className="impact">
    <h3>Другие пути к данным</h3>
    <Segments label="Доступ к данным">{(["read", "write"] as const).map(kind => <Button key={kind}
      aria-pressed={kind === filter} onClick={() => setFilter(kind === filter ? undefined : kind)}>
      {names[kind]} · {hits.filter(h => h.kind === kind).length}
    </Button>)}</Segments>
    {filter && hits.filter(h => h.kind === filter).map(h => <Button key={h.route.id + h.step}
      onClick={() => go({ route: h.route.id, step: h.step })}>{h.route.label}{h.route.app && " · " + h.route.app.name}<Icon name="right"/></Button>)}
  </section>;
}

function readFocus(index: RequestIndex): Focus | undefined {
  const query = new URLSearchParams(location.hash.slice(1));
  const route = query.get("route");
  if (!route || !index.routes.some(r => r.id === route)) return;
  const handler = query.get("handler") ?? undefined;
  const flow = requestFlow(index, route, 80, handler);
  const step = Number(query.get("step"));
  return { route, step: flow.steps[step] ? step : 0, handler: flow.steps.length ? handler : undefined, edge: query.has("edge") };
}
function writeFocus(focus: Focus, replace: boolean) {
  if (!replace) rememberCatalog();
  const params = new URLSearchParams({ route: focus.route, step: String(focus.step) });
  if (focus.handler) params.set("handler",focus.handler);
  if (focus.edge) params.set("edge","1");
  window.history[replace ? "replaceState" : "pushState"]({}, "", "#" + params.toString());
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

function Explorer({ index }: { index: RequestIndex }) {
  const [branch,setBranch]=useState(false);
  const [playing, setPlaying] = useState(false);
  const [search, setSearch] = useState(false);
  const [page, setPage] = useState<Page | undefined>(readPage);
  function browse(next?: Page, replace = false) {
    setPlaying(false);
    pushPage(next, replace);
    setPage(next);
  }
  const [history, setHistory] = useState<Focus[]>([]);
  const initial = useMemo((): Focus => {
    const route = index.routes.find(r => r.handlers.length === 1 && r.label.startsWith("POST "))
      ?? index.routes.find(r => r.handlers.length === 1) ?? index.routes[0];
    const first = requestFlow(index, route.id).steps.findIndex(s => !["entry", "handler", "call"].includes(s.kind));
    return { route: route.id, step: Math.max(0, first) };
  }, [index]);
  const [focus, setFocus] = useState(() => readFocus(index) ?? initial);
  useEffect(() => {
    function pop() {
      setBranch(false);
      setPage(readPage());
      setPlaying(false);
      setFocus(readFocus(index) ?? initial);
      setSearch(false);
      setHistory([]);
    }
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, [index,initial]);
  const appearance = useAppearance(index.project);
  const [customize, setCustomize] = useState(false);
  const [map, setMap] = useState(false);
  const wide = useWideScreen();
  // Defer the initial diagram on small screens and in the catalog. Once a
  // route has been viewed, keep its camera and layout while switching panels.
  const showMap = !page && (wide || map);
  const [mountedRoute, setMountedRoute] = useState(showMap ? focus.route : undefined);
  if (showMap && mountedRoute !== focus.route) setMountedRoute(focus.route);
  const { steps, warnings: issues } = useMemo(() => requestFlow(index, focus.route, 80, focus.handler), [index, focus.route, focus.handler]);
  const selected = focus.step;
  const step = steps[selected];
  const current = useMemo(() => index.routes.find(r => r.id === focus.route)!,[index,focus.route]);
  const scoped = useMemo(() => index.routes.some(r => r.app?.id !== current.app?.id),[index,current]);
  const [method, path] = current.label.split(/ (.*)/);
  const list = useRef<HTMLDivElement>(null);
  const detail = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const last = selected >= steps.length - 1;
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

  function select(i: number, edge = false) {
    if (!steps[i]) return;
    setPlaying(false);
    const next = { ...focus, step: i, edge };
    setFocus(next);
    writeFocus(next, true);
  }
  function go(next: Focus) {
    setPage(undefined);
    writeFocus(next, false);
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
    setSearch(true);
  }

  useEffect(() => {
    const el = list.current?.querySelector<HTMLElement>('[aria-current="step"]');
    el?.scrollIntoView({ block: "nearest" });
    if (detail.current) {
      const panel = detail.current;
      panel.scrollTop = 0;
      const current = panel.querySelector(".current")?.getBoundingClientRect();
      if (current) panel.scrollTop = Math.max(0, current.bottom - panel.getBoundingClientRect().bottom + 8);
      // At high zoom the step list and detail share the page scroll. A reused
      // keyboard control (e.g. “Показать шаг”) must remain in view after selection.
      const active=document.activeElement;
      if (active instanceof HTMLElement && panel.contains(active) && active.matches(":focus-visible")) {
        active.scrollIntoView({block:"nearest",inline:"nearest"});
      }
    }
  }, [focus, map]);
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
      if (branch || search || customize || page || e.defaultPrevented) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); open(); }
      if (e.key === "Escape") { if (playing) setPlaying(false); else back(); }
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const next = selected + (e.key === "ArrowDown" ? 1 : -1);
        select(next);
        if (list.current?.contains(document.activeElement)) {
          list.current.querySelectorAll("button")[next]?.focus();
        }
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const [heading, description] = step ? describe(step) : ["Путь не определён", ""];
  return <>
    <header>
      <a href="./index.html" aria-label="Atlas · Обзор проекта"><svg width="29" height="29" viewBox="0 0 30 30" aria-hidden>
        <path fill="var(--brand)" d="M2 26 14 3h4l-4 10-6 13z"/><path fill="currentColor" d="m18 8 10 18h-6l-2-4H11l3-5h4l-3-4z"/>
      </svg>Atlas</a>
      <span className="project" title={index.project}>{index.project}</span>
      <Button className="catalog-trigger appearance-trigger" onClick={() => browse({tab:"home"})} aria-label="Обзор системы" title="Обзор системы"><Icon name="map"/><span>Система</span></Button>
      <Button className="search" ref={trigger} onClick={open} aria-label="Поиск маршрута"><Icon name="search"/><span>Найти маршрут</span><kbd>⌘ / Ctrl K</kbd></Button>
      <IconButton className="appearance-trigger" name="palette" label="Оформление" aria-haspopup="dialog"
        onClick={() => { setPlaying(false); setCustomize(true); }}/>
      <a className="overview" href="./index.html#tab=code&mode=files">Файлы проекта ↗</a>
    </header>
    {customize && <Appearance {...appearance} close={() => setCustomize(false)}/>}
    {page && <CatalogDialog customize={()=>setCustomize(true)} page={page} index={index} move={browse} close={() => browse(undefined)}
      choose={(route, step) => go({route, step})}/>}
    {branch && <Dialog className="branch-dialog" title="Выбор шага" close={()=>setBranch(false)}>
      <div className="appearance-title">
        <h2>{parallel?"Параллельные вызовы":"Выбор ветки"}</h2>
        <IconButton name="close" label="Закрыть выбор" onClick={()=>setBranch(false)}/>
      </div>
      <p>{parallel?"Одна группа Promise.all. Порядок завершения неизвестен.":"Откройте вызов для одного из исходов условия. Фактический исход неизвестен."}</p>
      {choices.map(c=>{
        const action=steps[c.index];
        return <Button key={c.index} aria-current={selected===c.index} onClick={()=>{
          setBranch(false);
          select(c.index,true);
        }}>
          <b>{c.kind==="parallel"?"∥":c.kind==="then"?"Да":"Нет"}</b>
          <span><strong>{title(action)}</strong>
            <small>Шаг {c.index+1} · {action.evidence[0].file} · L{action.evidence[0].lines[0]}</small></span>
          <Icon name={selected===c.index?"check":"right"}/>
        </Button>;
      })}
    </Dialog>}
    {search && <Search index={index} choose={route => go({ route, step: 0 })} close={() => setSearch(false)}/>}
    <nav aria-label="Путь запроса">
      {history.length > 0 && <IconButton name="back" label="Назад к предыдущему пути" onClick={back}/>}
      <Button className="route" onClick={open} title={current.label}>
        <b>{method}</b><strong>{path}</strong>
        {scoped && <small title={current.app?.file ?? "Приложение неизвестно"}>{current.app?.name ?? "Не определено"}</small>}
        <Icon name="search" size={15}/>
      </Button>
      {focus.handler && <Button variant="link" className="variants" onClick={() => go({ route: focus.route, step: 0 })}>Обработчики · {current.handlers.length}</Button>}
      <div className="transport">
        <span role="status" aria-atomic="true">Шаг {step ? selected + 1 : 0} из {steps.length}
          {step && <span className="sr-only">. {stepName(step)}. {title(step)}. {step.inferred && "Предположение. "}{step.evidence[0].file}, строка {step.evidence[0].lines[0]}</span>}
        </span>
        <IconButton name="left" variant="outline" label="Предыдущий шаг" disabled={!selected} onClick={() => select(selected - 1)}/>
        <IconButton name="right" variant="outline" label="Следующий шаг" disabled={last} onClick={() => select(selected + 1)}/>
        <Button variant="primary" className="play" disabled={!canPlay} onClick={() => {
          if (!playing && last) select(0);
          setPlaying(!playing);
        }}><Icon name={playing ? "pause" : "play"}/>{playing ? "Пауза" : "Пройти"}</Button>
        {step && <Button variant="outline" className="toggle" onClick={() => setMap(!map)}><Icon name={map ? "list" : "map"}/>{map ? "Шаги" : "Карта"}</Button>}
      </div>
    </nav>
    {step ? <main className={map ? "show-map" : ""}>
      <div className="rail">
        <h3><Icon name="list"/>Путь запроса</h3>
        <div ref={list} className="steps">
          {steps.map((s, i) => <Button key={s.id} aria-current={i === selected ? "step" : undefined} onClick={() => select(i)}>
            <b>{s.order === "source" ? i + 1 : s.order === "parallel" ? "∥" : "?"}</b>
            <span><small>{stepName(s)}{s.inferred && " · предположение"}</small><strong>{title(s)}</strong></span>
          </Button>)}
        </div>
        <footer><i/>По исходному коду<br/><i className="dashed"/>Предположение</footer>
      </div>
      {mountedRoute === focus.route && <Graphic className="canvas" label="К шагам запроса" onRead={()=>{
        setMap(false);
        requestAnimationFrame(()=>list.current?.querySelector<HTMLButtonElement>("[aria-current]")?.focus());
      }}>
        <FlowMap key={focus.route} steps={steps} selected={selected} select={select} choices={chooseBranch}/>
      </Graphic>}
      <aside ref={detail} aria-label="Обоснование">
        <div className="eyebrow">Шаг {selected + 1} · {stepName(step)}</div>
        <h2>{heading}</h2>
        <p>{description}</p>
        <Badge inferred={step.inferred}>
          {step.inferred ? "≈ По правилу " + step.rule : <><Icon name="check" size={14}/> Видно в коде</>}
        </Badge>
        {step.order === "parallel" && <p className="note">Параллельная группа. Порядок завершения неизвестен.</p>}
        {step.guards?.map((g,i)=><p className="branch-note" key={i}><b>L{g.line}</b> {explanations[g.kind]}</p>)}
        {step.cycle && <p className="note">Повторный вызов. Раскрытие цикла остановлено.</p>}
        {decision && <div className="branch-stop" role="status">
          <b>Дальше нужен выбор шага</b>
          <p>Автопроход остановлен. Порядок выполнения не подтверждён.</p>
          <Button variant="link" onClick={()=>select(selected+1,true)}>Показать шаг {selected+2}<Icon name="right"/></Button>
        </div>}
        {chooseBranch && <Button variant="outline" className="branch-choices" aria-haspopup="dialog" onClick={chooseBranch}>
          <Icon name="path"/>{parallel?"Параллельные вызовы":"Выбрать ветку"} · {choices.length}<Icon name="right"/>
        </Button>}
        <Source key={step.id + String(focus.edge)} index={index} step={step} steps={steps} edge={!!focus.edge} select={select}/>
        {step.subscriptions?.length ? <div className="remote">
          <b>Подписки по конфигурации</b>
          <p>Факт доставки по коду определить нельзя.</p>
          {step.subscriptions.map(id => {
            const sub = index.workspace?.links.find(l => l.id === id);
            return sub && <Button key={id} variant="link" onClick={() => browse({tab:"home",link:id})}>
              {sub.destination} · {sub.channel?.group} <Icon name="right"/></Button>;
          })}
        </div> : null}
        {step.observations && <p>Наблюдений связи при выполнении · {step.observations}</p>}
        {step.remote?.observations && !step.observations && <p>Наблюдений суммарно по всем местам вызова · {step.remote.observations}</p>}
        {step.remote && <div className="remote">
          <b>{step.remote.source} → {step.remote.destination ?? "Неизвестно"}</b>
          {step.remote.endpoint && <p>Схема GraphQL · {step.remote.client}{step.remote.endpoint}</p>}
          {step.remote.rewrite && <p>На сервере после замены префикса · {step.remote.rewrite.path}</p>}
          {step.remote.reason && <p>{reasons[step.remote.reason]}</p>}
          {step.remote.contract && <Button variant="link" onClick={() => browse({tab:"flows",id:step.remote?.contract?.id})}>
            {step.remote.contract.file} · L{step.remote.contract.startLine} · {(step.remote.contract.comparison==="client_only" ? step.remote.contract.packageVersion : step.remote.contract.version) ?? "версия неизвестна"}
          </Button>}
          <ContractVersion contract={step.remote.contract}/>
          <Button variant="link" onClick={() => browse({tab:"home",link:step.remote?.id})}>Связи сервисов <Icon name="right"/></Button>
        </div>}
        {step.condition && <p className="note">Этот шаг доступен, если завершится без ошибки вызов {step.condition}.</p>}
        {!!current.constraints?.length && <p>Условия маршрута · {current.constraints.join(" · ")}</p>}
        {current.contractCandidate && <div className="remote">
          <b>Адрес не подтверждён</b>
          <p>В исходниках {current.contractCandidate.provider} версии {current.contractCandidate.version} найден {current.contractCandidate.label}.</p>
          <p>{current.contractCandidate.source.file} · L{current.contractCandidate.source.startLine}</p>
          <Button variant="link" onClick={() => browse({tab:"home"})}>Сверить версии <Icon name="right"/></Button>
        </div>}
        {current.contractSource && <p>Контракт · {current.contractSource.file} · L{current.contractSource.startLine}</p>}
        {issues.length > 0 && <p className="note">Неполный путь. {issues.map(w => warnings[w]).join(". ")}.</p>}
        {step.parent !== undefined && <Button variant="link" className="parent" onClick={() => select(step.parent!)}><Icon name="back"/>К шагу {step.parent + 1} · {title(steps[step.parent])}</Button>}
        {["read", "write"].includes(step.kind) && <Impact key={step.id} index={index} table={step.target} go={go}/>}
        <Button variant="link" className="show-object" onClick={() => browse({tab:"all",id:step.target})}>Связи и влияние <Icon name="right"/></Button>
      </aside>
    </main> : <section className="empty">
      <h2>{issues.map(w => warnings[w]).join(". ")}</h2>
      {current.handlers.length > 1 && <>
        <p>Выберите метод по файлу. Привязка к приложению пока неизвестна.</p>
        {current.handlers.map(h => <Button variant="outline" className="candidate" key={h.target}
          onClick={() => go({ route: current.id, handler: h.target, step: 1 })}>
          <strong>{h.label}</strong><small>{h.site.file} · L{h.site.startLine}</small>
        </Button>)}
      </>}
      <Button onClick={open}>Выбрать другой маршрут</Button>
    </section>}
  </>;
}

function NoRoutes({ index }: { index: RequestIndex }) {
  const appearance = useAppearance(index.project);
  const [customize,setCustomize] = useState(false);
  const [page, setPage] = useState<Page | undefined>(() => readPage() ?? {tab:"home"});
  function move(next?: Page, replace = false) {
    pushPage(next, replace);
    setPage(next);
  }
  useEffect(() => {
    const pop = () => setPage(readPage());
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  return <section className="empty">
    {customize && <Appearance {...appearance} close={()=>setCustomize(false)}/>}
    <h1>Маршруты не найдены</h1>
    <p>В обзоре можно изучить компоненты, события и файлы.</p>
    <Button variant="primary" onClick={() => move({tab:"home"})}>Обзор системы</Button>
    {page && <CatalogDialog customize={()=>setCustomize(true)} index={index} page={page} move={move} close={() => move()} choose={() => move({tab:"flows"})}/>}
  </section>;
}

if (document.body.dataset.view === "system" && !location.hash) pushPage({ tab:"home" }, true);
const index = window.__ATLAS_FLOW__;
createRoot(document.getElementById("root")!).render(index?.routes?.length
  ? <Explorer index={index}/> : index ? <NoRoutes index={index}/>
  : <section className="empty"><h1>Не удалось прочитать данные</h1>
    <p>Повторите atlas scan и откройте flow.html из папки viewer.</p>
    <a href="./index.html">Обзор проекта</a></section>);
