import { msg } from "./i18n";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { objectFindings, qualityFindings, type Finding } from "../src/core/quality";
import type { CatalogIndex, Item } from "../src/core/impact";
import type { Page, Move } from "./catalog";
import { restoredRows } from "./history";
import { Button, IconButton, SearchField, Select } from "./ui";
import { Icon } from "./icon";
import { kinds, severity } from "./labels";
import "./quality.css";

type Props = {catalog:CatalogIndex; page:Page; move:Move; details:ReactNode; visit:(item:Item,line?:number,parent?:Item,impact?:boolean)=>void;
  projects:string[]; pinned:string[]; toggle:(id:string)=>void};

const rules = new Map<string,[string,string,string]>([
  ["controller-database-access", [msg("Обращение к БД из контроллера"), msg("В методе контроллера найдена операция с базой данных."),
    msg("Вынесите работу с данными в сервис или репозиторий. Проверьте, что ответ и обработка ошибок остались прежними.")]],
  ["route-without-service", [msg("Вызов сервиса не найден"), msg("Atlas проверил обработчик и его локальные вызовы. Связь с известным сервисом не найдена."),
    msg("Проверьте, есть ли в обработчике бизнес-логика. Если есть, перенесите её в сервис. Для простого ответа отдельный сервис может не понадобиться.")]],
  ["missing-service-test", [msg("Нет связи с тестом"), msg("Atlas не нашёл импорт сервиса в файлах *.spec.ts или *.test.ts. Косвенные проверки могли остаться за пределами анализа."),
    msg("Проверьте существующие сценарии для публичных методов. Добавьте тесты на основной результат и ошибки, если они ещё не покрыты.")]],
  ["too-many-dependencies", [msg("Много зависимостей"), msg("В конструкторе больше пяти внедряемых параметров."),
    msg("Сгруппируйте зависимости по задачам. Проверьте, можно ли выделить независимые операции в отдельный сервис.")]],
  ["too-many-external-apis", [msg("Много внешних API"), msg("Сервис связан более чем с тремя внешними API."),
    msg("Изолируйте интеграции в адаптерах. Проверьте таймауты и поведение при недоступности каждого API.")]],
  ["large-controller", [msg("Много методов в контроллере"), msg("В контроллере больше десяти методов."),
    msg("Сгруппируйте маршруты по ресурсам и проверьте, какие группы можно выделить в отдельные контроллеры.")]],
  ["missing-container-resources", [msg("Ресурсы контейнера не заданы"), msg("В описании контейнера не найдены запросы или лимиты CPU и памяти."),
    msg("Сверьте фактическую нагрузку и настройки кластера. Задайте requests и limits с учётом пиков.")]],
  ["missing-container-probes", [msg("Неполная проверка состояния"), msg("Для контейнера не найдена readinessProbe или livenessProbe."),
    msg("Проверьте итоговый манифест и настройте обе пробы для управления трафиком и перезапуском контейнера.")]],
  ["mutable-container-image", [msg("Версия образа не закреплена"), msg("У образа отсутствует явная версия или указан тег latest."),
    msg("Закрепите версию или digest образа, чтобы повторное развёртывание использовало ту же сборку.")]],
  ["destructive-migration", [msg("Удаление структуры БД"), msg("В миграции найдены операции удаления объектов базы данных."),
    msg("Сверьте направление миграции, совместимость со старой версией приложения, резервную копию и сценарий отката.")]],
  ["single-production-replica", [msg("Мало реплик в production"), msg("В манифесте production указано меньше двух реплик."),
    msg("Проверьте требования к доступности, автоскейлинг и бюджет. Для непрерывной работы рассмотрите минимум две реплики.")]],
  ["circular-import", [msg("Циклический импорт"), "", msg("Вынесите общий контракт или измените направление одной из зависимостей.")]],
]);
export const riskTitle = (risk:Item) => rules.get(risk.risk?.rule ?? "")?.[0] ?? risk.label;
const title = (finding:Finding) => riskTitle(finding.risk);
const units:Record<string,string>={
  "large-controller":msg("Методов в контроллере"), "too-many-dependencies":msg("Параметров конструктора"),
  "too-many-external-apis":msg("Внешних API"),"single-production-replica":msg("Реплик в манифесте"),
  "destructive-migration":msg("Удаляемых объектов"),
};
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
    <Icon name="check"/>{msg("Разбор риска")}</Button>;
  if (!direct.length && !nearby.length) return null;
  return <div className="risk-links">
    {direct.length>0 && <Button variant="link" onClick={()=>move(riskPage(item))}><Icon name="warn"/>{msg("Риски объекта ·")+" "}{direct.length}</Button>}
    {!!nearby.length && <Button onClick={()=>move(riskPage(item,true))}><Icon name="file"/>{msg("Другие объекты файла ·")+" "}{nearby.length}</Button>}
  </div>;
}

export function QualityWorkspace(props:Props) {
  const {catalog,page,move,projects}=props;
  const [limit,setLimit]=useState(restoredRows);
  const input=useRef<HTMLInputElement>(null);
  const findings=report(catalog);
  const candidate=page.root && catalog.nodes.get(page.root);
  const root=candidate && (!page.project || candidate.project===page.project) ? candidate : undefined;
  const scoped=useMemo(()=>root ? objectFindings(findings,root) : undefined,[findings,root]);
  const nearby=page.mode==="nearby";
  const list=page.root ? (nearby ? scoped?.nearby : scoped?.direct) ?? [] :
    findings.filter(f=>!page.project || f.risk.project===page.project);
  const available=new Map(list.map(f=>[f.rule,rules.get(f.rule)?.[0] ?? f.rule]));
  const needle=page.match?.trim().toLowerCase() ?? "";
  const matches=list.filter(f=>(!page.group || page.group===f.rule) &&
    (!needle || [f.target?.id,f.target?.label,f.risk.project,f.risk.file,f.risk.label,title(f),f.rule].some(v=>v?.toLowerCase().includes(needle))));
  const filtered=page.severity ? matches.filter(f=>page.severity===f.risk.severity) : matches;
  const index=page.pick ? filtered.findIndex(f=>f.risk.id===page.pick) : 0;
  const selected=filtered[index];
  const filter=(patch:Partial<Page>,replace=false)=>{
    if(!patch.pick) setLimit(40);
    previous.current=undefined;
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
  const empty=page.pick ? msg("Риск недоступен с этими фильтрами.") : !root && page.root ? msg("Объекта нет в этом снимке.") :
    !list.length ? root ? nearby ? msg("Для других объектов файла рисков не найдено.") : msg("У этого объекта прямых рисков нет.") :
    msg("Правила Atlas не выявили рисков в выбранной области.") : msg("Ничего не найдено.");
  const count=Math.max(limit,index+1,restoredRows());
  const stale=!!page.pick && !selected;
  return <div className={"data-area quality"+(page.pick?" has-pick":"")}>
    <div className="data-side" ref={side}>
      <div className="data-filters">
        <div className="risk-heading"><h2>{msg("Что проверить?")}</h2>
          {(page.group || page.match || page.severity) && <Button variant="link" onClick={reset}>{msg("Сбросить")}</Button>}</div>
        {root && scoped ? <>
          <Button className="data-root" onClick={clear}><Icon name="file"/>{root.label}<Icon name="close"/></Button>
          <div className="switch">
            <Button aria-pressed={!nearby} onClick={()=>move(riskPage(root))}>{msg("Объект ·")+" "}{scoped.direct.length}</Button>
            <Button aria-pressed={nearby} onClick={()=>move(riskPage(root,true))}>{msg("Другие в файле ·")+" "}{scoped.nearby.length}</Button>
          </div>
        </> : !!projects.length && <Select label={msg("Проект рисков")} value={page.project ?? ""}
          onChange={e=>move({tab:"quality",project:e.target.value})}>
          <option value="">{msg("Все проекты")}</option>
          {page.project && !projects.includes(page.project) && <option value={page.project}>{page.project}{" "+msg("· нет в отчёте")}</option>}
          {projects.map(id=><option key={id} value={id}>{id}</option>)}
        </Select>}
        <SearchField input={input} label={msg("Поиск по рискам")} value={page.match ?? ""}
          placeholder={msg("Объект, файл или правило")} change={match=>filter({match},true)}
          onKeyDown={e=>{
            if(e.nativeEvent.isComposing)return;
            if(e.key==="Enter" && filtered[0]) filter({pick:filtered[0].risk.id});
            if(e.key==="ArrowDown"){e.preventDefault();side.current?.querySelector<HTMLButtonElement>("[data-id]")?.focus();}
          }}/>
        <Select label={msg("Важность")} value={page.severity ?? ""} onChange={e=>filter({severity:e.target.value})}>
          <option value="">{msg("Все уровни")}</option>{Object.entries(severity).map(([id,label])=>
            <option key={id} value={id}>{label} · {matches.filter(f=>f.risk.severity===id).length}</option>)}
        </Select>
        <Select label={msg("Правило")} value={page.group ?? ""} onChange={e=>filter({group:e.target.value})}>
          <option value="">{msg("Все правила")}</option>
          {page.group && !available.has(page.group) && <option value={page.group}>{msg("Правило вне выборки")}</option>}{[...available].map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </Select>
      </div>
      <div className="data-counter" role="status"><span>{nearby?msg("Риски у других объектов"):msg("Риски по важности")}</span><strong>{filtered.length}{" "+msg("из")+" "}{list.length}</strong></div>
      <div className="data-list" data-rows={count} key={JSON.stringify([page.match,page.group,page.severity,page.mode,page.project])}>
        {!filtered.length && <div className="risk-empty"><p>{empty}</p>
          {list.length ? <Button variant="outline" onClick={reset}>{msg("Сбросить фильтры")}</Button> :
            (page.project || page.root) && <Button variant="outline" onClick={clear}>{msg("Все риски")}</Button>}</div>}
        {filtered.slice(0,count).map(f=><Button key={f.risk.id} data-id={f.risk.id} aria-current={selected===f}
          onClick={()=>move({...page,pick:f.risk.id})}>
          <span><span className={"lib-type "+f.risk.severity}>{severity[f.risk.severity ?? ""] ?? msg("Без уровня")}</span>
            <strong>{title(f)}</strong>
            <small>{[f.risk.project,f.target?.ops?.environment,f.target?.type==="file" ? f.target.name : f.target?.label ?? msg("Объект неизвестен")].filter(Boolean).join(" · ")}</small>
            {f.rule==="circular-import" && <small>{msg("Импортирует")+" "}{f.risk.description?.split(" -> ")[1]?.split("/").pop()?.replace(/^file:/,"")}</small>}</span>
          <Icon name="right"/></Button>)}
        {filtered.length>count && <Button variant="link" onClick={()=>setLimit(count+40)}>{msg("Показать ещё")}</Button>}
      </div>
    </div>
    {selected && props.details ? props.details :
    <div className="data-detail" key={selected?.risk.id} ref={panel} tabIndex={-1} aria-label={msg("Разбор риска")}>
      <Button className="data-back" variant="link" onClick={()=>{setLimit(count);move({...page,pick:undefined});}}><Icon name="left"/>{msg("К списку")}</Button>
      {nearby && root && <p className="data-warning">{msg("Тот же файл · предупреждение относится к другому объекту, не к")+" "}{root.label}.</p>}
      {selected ? <RiskCard {...props} finding={selected}/> : <div className="risk-empty">
        <p>{empty}</p>
        {stale && <Button variant="outline" onClick={reset}>{msg("Открыть список")}</Button>}
        {!list.length && !page.pick && <p>{msg("Учитываются только правила статического анализа. Проверьте состав проекта в обзоре.")}</p>}
      </div>}
      <small className="risk-note">{msg("Статический анализ. Проверьте вывод по исходникам и настройкам окружения.")}</small>
    </div>}
  </div>;
}

function RiskCard({finding,visit,catalog,pinned,toggle}:Props & {finding:Finding}) {
  const {risk,rule,target,source}=finding;
  const copy=rules.get(rule);
  const line=risk.line ?? source?.line ?? target?.line;
  const file=source?.file ?? risk.file ?? target?.file;
  const path=risk.project && file?.startsWith(risk.project+"/") ? file.slice(risk.project.length+1) : file;
  const location=[path,line && "L"+line].filter(Boolean).join(" · ");
  const saved=pinned.includes(risk.id);
  return <div className="risk-card">
    <div className="risk-heading"><div><span className={"lib-type "+risk.severity}>{severity[risk.severity ?? ""] ?? msg("Без уровня")}{" "+msg("риск")}</span>
      {risk.project && <small>{risk.project}</small>}</div>
      <IconButton variant="outline" name="star" aria-pressed={saved} label={saved?msg("Убрать из избранного"):msg("В избранное")} onClick={()=>toggle(risk.id)}/></div>
    <h2>{title(finding)}</h2>
    {target && target.type!=="file" && <div className="risk-subtitle">{kinds[target.type] ?? target.type}{target.ops?.environment && " · "+target.ops.environment}</div>}
    <section>
      <h3><Icon name="search"/>{msg("Что обнаружено")}</h3>
      {rule==="circular-import" && risk.description ?
        <ImportCycle files={cycleFiles(catalog,finding)} open={item=>visit(item,undefined,risk)}/> : <>
        <p>{copy?.[1] || risk.description || risk.label}</p>
        {risk.risk?.count!==undefined && <p className="risk-metric">{units[rule] ?? msg("Найдено совпадений")} · <b>{risk.risk.count}</b></p>}
        {target ? <Button className="risk-target" data-target={target.id} onClick={()=>visit(target,undefined,risk)}>
          <span><strong>{target.label}</strong><small>{location || target.project || target.id}</small></span>
          <span className="risk-open">{msg("К объекту")}<Icon name="right"/></span></Button>
          : <p>{msg("Точная связь с объектом отсутствует в снимке.")}</p>}
        {source && <Button variant="link" className="risk-source" onClick={()=>visit(source,line,risk)}>
          <Icon name="call"/>{line?(msg("Открыть строку")+" ")+line:msg("Открыть метод")} · {source.label}<Icon name="right"/></Button>}
      </>}
    </section>
    <section className="risk-advice"><h3><Icon name="check"/>{msg("Что проверить")}</h3><p>{copy?.[2] ?? risk.detail ?? msg("Сверьте результат с исходным кодом.")}</p></section>
    <div className="risk-actions">
      {target && <Button variant="primary" onClick={()=>visit(target,undefined,risk,true)}><Icon name="path"/>{msg("Что затронет")}</Button>}
      <Button variant="outline" onClick={()=>visit(risk,undefined,risk)}><Icon name="list"/>{msg("Связи риска")}</Button>
    </div>
  </div>;
}

function cycleFiles(catalog:CatalogIndex,{risk,target}:Finding):Item[] {
  if(!target || !risk.description) return [];
  const files:Item[]=[];
  for (const id of risk.description.split(" -> ")) {
    const file=catalog.nodes.get(risk.project ? risk.project+"::"+id : id);
    if(file?.type!=="file" || file.project!==risk.project) return [];
    const previous=files.at(-1);
    if(previous && !catalog.outgoing.get(previous.id)?.some(e=>e.type==="imports" && e.to===file.id)) return [];
    files.push(file);
  }
  return files.length>=2 && files[0]===target && files.at(-1)===target ? files : [];
}

export function cycleStep(catalog:CatalogIndex,risk:Item,file:Item) {
  if(risk.risk?.rule!=="circular-import" || file.type!=="file") return;
  const finding=report(catalog).find(f=>f.risk===risk);
  const files=finding && cycleFiles(catalog,finding);
  if(!files?.length) return;
  const step=files.indexOf(file);
  if(step>=0) return (msg("Шаг")+" ")+(step+1)+(" "+msg("из")+" ")+files.length;
}

function ImportCycle({files,open}:{files:Item[]; open:(file:Item)=>void}) {
  if(!files.length) return <p>{msg("Не удалось подтвердить все переходы между файлами в этом снимке.")}</p>;
  return <>
    <p>{msg("Файл импортирует код, который по цепочке снова зависит от него. Выберите шаг, чтобы увидеть связи файла.")}</p>
    <ol className="risk-cycle">
      {files.map((file,i)=>{
        const path=file.label;
        const end=i===files.length-1;
        return <li key={i}>
          <Button className={!i?"risk-target":"cycle-file"} data-target={file.id} onClick={()=>open(file)}>
            <span className="cycle-index">{end?<Icon name="back"/>:i+1}</span>
            <span><small>{!i?msg("Начало"):end?msg("Снова исходный файл"):msg("Импортирует")}</small>
              <strong>{file.name ?? path}</strong><small>{path}</small></span><Icon name="right"/>
          </Button>
        </li>;
      })}
    </ol>
  </>;
}
