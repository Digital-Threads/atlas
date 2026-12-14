import { useEffect, useMemo, useRef, useState } from "react";
import { objectFindings, qualityFindings, type Finding } from "../src/core/quality";
import type { CatalogIndex, Item } from "../src/core/impact";
import type { Page } from "./catalog";
import { Button, IconButton, Select } from "./ui";
import { Icon } from "./icon";
import { kinds, severity } from "./labels";
import "./quality.css";

type Move = (page: Page, replace?: boolean) => void;
type Props = {catalog:CatalogIndex; page:Page; move:Move; visit:(item:Item,line?:number)=>void;
  projects:string[]; pinned:string[]; toggle:(id:string)=>void};

const rules = new Map<string,[string,string,string]>([
  ["controller-database-access", ["Обращение к БД из контроллера", "В методе контроллера найдена операция с базой данных.",
    "Вынесите работу с данными в сервис или репозиторий. Проверьте, что ответ и обработка ошибок остались прежними."]],
  ["route-without-service", ["Вызов сервиса не найден", "Atlas проверил обработчик и его локальные вызовы. Связь с известным сервисом не найдена.",
    "Проверьте, есть ли в обработчике бизнес-логика. Если есть, перенесите её в сервис. Для простого ответа отдельный сервис может не понадобиться."]],
  ["missing-service-test", ["Нет связи с тестом", "Atlas не нашёл импорт сервиса в файлах *.spec.ts или *.test.ts. Косвенные проверки могли остаться за пределами анализа.",
    "Проверьте существующие сценарии для публичных методов. Добавьте тесты на основной результат и ошибки, если они ещё не покрыты."]],
  ["too-many-dependencies", ["Много зависимостей", "В конструкторе больше пяти внедряемых параметров.",
    "Сгруппируйте зависимости по задачам. Проверьте, можно ли выделить независимые операции в отдельный сервис."]],
  ["too-many-external-apis", ["Много внешних API", "Сервис связан более чем с тремя внешними API.",
    "Изолируйте интеграции в адаптерах. Проверьте таймауты и поведение при недоступности каждого API."]],
  ["large-controller", ["Много методов в контроллере", "В контроллере больше десяти методов.",
    "Сгруппируйте маршруты по ресурсам и проверьте, какие группы можно выделить в отдельные контроллеры."]],
  ["missing-container-resources", ["Ресурсы контейнера не заданы", "В описании контейнера не найдены запросы или лимиты CPU и памяти.",
    "Сверьте фактическую нагрузку и настройки кластера. Задайте requests и limits с учётом пиков."]],
  ["missing-container-probes", ["Неполная проверка состояния", "Для контейнера не найдена readinessProbe или livenessProbe.",
    "Проверьте итоговый манифест и настройте обе пробы для управления трафиком и перезапуском контейнера."]],
  ["mutable-container-image", ["Версия образа не закреплена", "У образа отсутствует явная версия или указан тег latest.",
    "Закрепите версию или digest образа, чтобы повторное развёртывание использовало ту же сборку."]],
  ["destructive-migration", ["Удаление структуры БД", "В миграции найдены операции удаления объектов базы данных.",
    "Сверьте направление миграции, совместимость со старой версией приложения, резервную копию и сценарий отката."]],
  ["single-production-replica", ["Мало реплик в production", "В манифесте production указано меньше двух реплик.",
    "Проверьте требования к доступности, автоскейлинг и бюджет. Для непрерывной работы рассмотрите минимум две реплики."]],
  ["circular-import", ["Циклический импорт", "", "Вынесите общий контракт или измените направление одной из зависимостей."]],
]);
const title = (finding:Finding) => rules.get(finding.rule)?.[0] ?? finding.risk.label;
const riskPage = (item:Item,nearby=false):Page => ({tab:"quality",project:item.project,root:item.id,mode:nearby?"nearby":undefined});

// Each loaded snapshot has an immutable index shared by the dialog and inspector.
const reports=new WeakMap<CatalogIndex,Finding[]>();
function report(catalog:CatalogIndex) {
  const saved=reports.get(catalog);
  if (saved) return saved;
  const findings=qualityFindings(catalog);
  reports.set(catalog,findings);
  return findings;
}

export function ObjectRisks({item,catalog,move}:{item:Item;catalog:CatalogIndex;move:Move}) {
  const {direct,nearby}=useMemo(()=>objectFindings(report(catalog),item),[catalog,item]);
  if (item.type==="risk") return <Button variant="link" onClick={()=>move({tab:"quality",project:item.project,pick:item.id})}>
    <Icon name="check"/>Разбор риска</Button>;
  if (!direct.length && !nearby.length) return null;
  return <div className="risk-links">
    <Button variant="link" onClick={()=>move(riskPage(item))}><Icon name="warn"/>Риски объекта · {direct.length}</Button>
    {!!nearby.length && <Button onClick={()=>move(riskPage(item,true))}><Icon name="file"/>Другие объекты файла · {nearby.length}</Button>}
  </div>;
}

export function QualityWorkspace(props:Props) {
  const {catalog,page,move,projects}=props;
  const [limit,setLimit]=useState(40);
  const findings=report(catalog);
  const root=page.root && catalog.nodes.get(page.root);
  const scoped=useMemo(()=>root ? objectFindings(findings,root) : undefined,[findings,root]);
  const nearby=page.mode==="nearby";
  const list=page.root ? (nearby ? scoped?.nearby : scoped?.direct) ?? [] :
    findings.filter(f=>!page.project || f.risk.project===page.project);
  const available=new Map(list.map(f=>[f.rule,rules.get(f.rule)?.[0] ?? f.rule]));
  const needle=page.match?.trim().toLowerCase() ?? "";
  const filtered=list.filter(f=>(!page.group || page.group===f.rule) && (!page.severity || page.severity===f.risk.severity) &&
    (!needle || [f.target?.id,f.target?.label,f.risk.file,f.risk.label,title(f),f.rule].some(v=>v?.toLowerCase().includes(needle))));
  const index=page.pick ? filtered.findIndex(f=>f.risk.id===page.pick) : 0;
  const selected=filtered[index];
  const filter=(patch:Partial<Page>,replace=false)=>{
    setLimit(40);
    move({...page,pick:undefined,...patch},replace);
  };
  const side=useRef<HTMLDivElement>(null);
  const panel=useRef<HTMLDivElement>(null);
  const previous=useRef<string>(undefined);
  useEffect(()=>{
    if (page.pick) {
      previous.current=page.pick;
      panel.current?.focus({preventScroll:true});
      side.current?.querySelector('[aria-current="true"]')?.scrollIntoView({block:"nearest"});
    } else if (previous.current) {
      [...side.current?.querySelectorAll<HTMLButtonElement>("[data-id]") ?? []].find(n=>n.dataset.id===previous.current)?.focus();
      previous.current=undefined;
    }
  },[page.pick]);
  const reset=()=>move({tab:"quality",project:page.project,root:page.root,mode:page.mode});
  const clear=()=>move({tab:"quality"});
  const empty=page.pick ? "Риск недоступен с этими фильтрами." : !root && page.root ? "Объекта нет в этом снимке." :
    !list.length ? root ? nearby ? "Для других объектов файла рисков не найдено." : "У этого объекта прямых рисков нет." :
    "Правила Atlas не выявили рисков в выбранной области." : "Ничего не найдено.";
  const count=Math.max(limit,index+1);
  return <div className={"data-area quality"+(page.pick?" has-pick":"")}>
    <div className="data-side" ref={side}>
      <div className="data-filters">
        <div className="risk-heading"><h2>Риски</h2>
          {(page.group || page.match || page.severity) && <Button variant="link" onClick={reset}>Сбросить</Button>}</div>
        {root && scoped ? <>
          <Button className="data-root" onClick={clear}><Icon name="file"/>{root.label}<Icon name="close"/></Button>
          <div className="switch">
            <Button aria-pressed={!nearby} onClick={()=>move(riskPage(root))}>Объект · {scoped.direct.length}</Button>
            <Button aria-pressed={nearby} onClick={()=>move(riskPage(root,true))}>Другие в файле · {scoped.nearby.length}</Button>
          </div>
        </> : !!projects.length && <Select label="Проект рисков" value={page.project ?? ""}
          onChange={e=>move({tab:"quality",project:e.target.value})}>
          <option value="">Все проекты</option>{projects.map(id=><option key={id} value={id}>{id}</option>)}
        </Select>}
        <label><Icon name="search"/><input type="search" aria-label="Поиск по рискам" value={page.match ?? ""}
          placeholder="Объект, файл или правило…" onChange={e=>filter({match:e.target.value},true)}
          onKeyDown={e=>{if(e.key==="Enter" && filtered[0]) filter({pick:filtered[0].risk.id});}}/></label>
        <Select label="Важность" value={page.severity ?? ""} onChange={e=>filter({severity:e.target.value})}>
          <option value="">Все уровни</option>{Object.entries(severity).map(([id,label])=>
            <option key={id} value={id}>{label} · {list.filter(f=>f.risk.severity===id).length}</option>)}
        </Select>
        <Select label="Правило" value={page.group ?? ""} onChange={e=>filter({group:e.target.value})}>
          <option value="">Все правила</option>{[...available].map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </Select>
      </div>
      <div className="data-counter" role="status"><span>{nearby?"Другие объекты файла":"По важности"}</span><strong>{filtered.length} из {list.length}</strong></div>
      <div className="data-list" key={JSON.stringify([page.match,page.group,page.severity,page.mode,page.project])}>
        {!filtered.length && <div className="risk-empty"><p>{empty}</p>
          {list.length ? <Button variant="outline" onClick={reset}>Сбросить фильтры</Button> :
            (page.project || page.root) && <Button variant="outline" onClick={clear}>Все риски</Button>}</div>}
        {filtered.slice(0,count).map(f=><Button key={f.risk.id} data-id={f.risk.id} aria-current={selected===f}
          onClick={()=>move({...page,pick:f.risk.id})}>
          <span><span className={"lib-type "+f.risk.severity}>{severity[f.risk.severity ?? ""] ?? "Без уровня"}</span>
            <strong>{title(f)}</strong><small>{[f.risk.project,f.target?.label ?? "Объект неизвестен"].filter(Boolean).join(" · ")}</small></span>
          <Icon name="right"/></Button>)}
        {filtered.length>count && <Button variant="link" onClick={()=>setLimit(count+40)}>Показать ещё</Button>}
      </div>
    </div>
    <div className="data-detail" key={selected?.risk.id} ref={panel} tabIndex={-1} aria-label="Разбор риска">
      <Button className="data-back" variant="link" onClick={()=>move({...page,pick:undefined})}><Icon name="left"/>К списку</Button>
      {nearby && root && <p className="data-warning">Тот же файл · предупреждение относится к другому объекту, не к {root.label}.</p>}
      {selected ? <RiskCard {...props} finding={selected}/> : <div className="risk-empty">{empty}</div>}
      <small className="risk-note">{catalog.incomplete && "Часть связей системы не подтверждена. "}Статический анализ. Проверьте вывод по исходникам и настройкам окружения.</small>
    </div>
  </div>;
}

function RiskCard({finding,visit,move,pinned,toggle}:Props & {finding:Finding}) {
  const {risk,rule,target,source}=finding;
  const copy=rules.get(rule);
  const line=risk.line ?? source?.line ?? target?.line;
  const file=risk.file ?? target?.file;
  const path=risk.project && file?.startsWith(risk.project+"/") ? file.slice(risk.project.length+1) : file;
  const location=[path,line && "L"+line].filter(Boolean).join(" · ");
  const saved=pinned.includes(risk.id);
  return <div className="risk-card">
    <div className="risk-heading"><div><span className={"lib-type "+risk.severity}>{severity[risk.severity ?? ""] ?? "Без уровня"} риск</span>
      {risk.project && <small>{risk.project}</small>}</div>
      <IconButton variant="outline" name="star" aria-pressed={saved} label={saved?"Убрать из избранного":"В избранное"} onClick={()=>toggle(risk.id)}/></div>
    <h2>{title(finding)}</h2>
    <code>{rule}</code>
    <section>
      <h3><Icon name="entry"/>Объект проверки</h3>
      {target ? <Button className="risk-target" data-target={target.id} onClick={()=>visit(target)}>
        <span><strong>{target.label}</strong><small>{kinds[target.type] ?? target.type} · {target.id}</small></span><Icon name="right"/></Button>
        : <p>Точная связь с объектом отсутствует в снимке.</p>}
      <h3><Icon name="search"/>Что обнаружено</h3>
      <p>{copy?.[1] || risk.description || risk.label} {risk.risk?.count !== undefined && <b>В снимке · {risk.risk.count}</b>}</p>
      {source ? <Button variant="link" className="risk-source" onClick={()=>visit(source,line)}>
        <Icon name="call"/>{location || source.label}<Icon name="right"/></Button> : location && <small>{location}</small>}
    </section>
    <section className="risk-advice"><h3><Icon name="check"/>Что проверить</h3><p>{copy?.[2] ?? risk.detail ?? "Сверьте результат с исходным кодом."}</p></section>
    <div className="risk-actions">
      {target && <Button variant="primary" onClick={()=>move({tab:"all",id:target.id,impact:"1"})}><Icon name="path"/>Что затронет</Button>}
      <Button variant="outline" onClick={()=>visit(risk)}><Icon name="list"/>Все связи</Button>
    </div>
  </div>;
}
