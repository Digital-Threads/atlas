import { msg, locale } from "./i18n";
import type { RequestIndex } from "../src/core/request-flow";
import { useEffect, useMemo, useRef, useState } from "react";
import { historyTable, removed, type MigrationOperation } from "../src/core/data-history";
import type { CatalogIndex, Item } from "../src/core/impact";
import type { Choose, Page } from "./catalog";
import { Database } from "./database";
import { Icon } from "./icon";
import { Button, IconButton, Segments, Select } from "./ui";
import { ClickHouse } from "./clickhouse";
import "./data-workspace.css";

export type DataProps = {
  index: RequestIndex; choose: Choose;
  catalog: CatalogIndex; page: Page; move: (p: Page, replace?: boolean) => void;
  visit: (item: Item, line?: number) => void;
};
const sections = [["schema",msg("Схема БД"),"read"],["migrations",msg("Миграции"),"history"],["clickhouse","ClickHouse","bars"]] as const;
const byName = new Intl.Collator(locale,{ numeric:true });
const rollback = { detected:msg("Откат описан"), missing:msg("Откат не найден"), empty:msg("Откат пуст"), unknown:msg("Откат неясен") };
const actions = { create:msg("Создание"), alter:msg("Изменение"), drop:msg("Удаление"), truncate:msg("Очистка"), insert:msg("Вставка"), update:msg("Обновление"), delete:msg("Удаление строк"), unknown:msg("Команда не распознана") };
const kinds = { table:msg("Таблица"), column:msg("Поле"), index:msg("Индекс"), constraint:msg("Ограничение"), view:msg("Представление"),
  materialized_view:msg("Материализованное представление"), schema:msg("Схема"), database:msg("База данных") };

export function DataWorkspace(props: DataProps) {
  const { page, move } = props;
  const mode = page.mode ?? "schema";
  return <>
    <div className="data-nav">
      <Segments label={msg("Данные")}>{sections.map(([id,label,icon])=>
        <Button key={id} aria-pressed={mode===id} onClick={()=>mode!==id && move({tab:"data",mode:id,project:page.project})}>
          <Icon name={icon}/>{label}
        </Button>)}</Segments>
    </div>
    {mode==="migrations" || mode==="clickhouse" ? <Explorer key={mode} {...props}/> : <Database {...props}/>}
  </>;
}

function matches(op: MigrationOperation, filter?: string) {
  if (filter==="removed") return removed(op);
  if (filter==="index") return op.kind==="index";
  return !filter || op.action===filter;
}
const forward = (item: Item) => item.migration!.operations.filter(o=>o.phase==="up");
function summary(item: Item) {
  if (!item.migration) return item.type==="table" ? item.clickhouse?.engine ?? msg("Таблица") : msg("Материализованное представление");
  const ops = forward(item);
  return <>{msg("Операций")+" "}{ops.length} · {rollback[item.migration.rollback]}
    {ops.some(removed) && <span className="data-alert"><Icon name="warn" size={14}/>{msg("Удаление")}</span>}</>;
}

function Explorer(props: DataProps) {
  const { catalog, page, move } = props;
  const history = page.mode==="migrations";
  const [limit,setLimit] = useState(40);
  const search = page.match?.trim().toLowerCase() ?? "";
  const list = useMemo(()=>Array.from(catalog.nodes.values()).filter(n=>history ? n.migration : n.clickhouse)
    .sort((a,b)=>byName.compare(history ? a.file ?? a.label : a.label,history ? b.file ?? b.label : b.label))
    .map(item=>({item, text:[item.label,item.file,item.project,item.clickhouse?.engine,item.clickhouse?.target,
      ...item.clickhouse?.sources ?? [], ...item.migration?.operations.flatMap(op=>[op.table,op.name,...op.columns ?? []]) ?? []]
      .join(" ").toLowerCase()})),[catalog,history]);
  const projects = useMemo(()=>{
    const ids = new Set<string>();
    for (const node of catalog.nodes.values()) if (node.project) ids.add(node.project);
    return [...ids].sort();
  },[catalog]);
  const rows = useMemo(()=>{
    const filtered = list.filter(({item,text})=>{
      if (page.project && item.project!==page.project || search && !text.includes(search)) return false;
      if (page.root && !item.migration?.operations.some(o=>o.table && historyTable(catalog,item,o.table)?.id===page.root)) return false;
      if (!page.status) return true;
      if (!item.migration) return item.type===page.status;
      if (page.status==="rollback") return item.migration.rollback==="detected";
      return forward(item).some(o=>matches(o,page.status) &&
        (!page.root || (o.table && historyTable(catalog,item,o.table)?.id===page.root)));
    });
    return page.direction==="desc" ? filtered.reverse() : filtered;
  },[catalog,list,page.project,page.root,page.status,page.direction,search]);
  const selected = page.pick ? rows.find(r=>r.item.id===page.pick)?.item : rows[0]?.item;
  const reset = () => move({tab:"data",mode:page.mode});
  const filter = (next: Partial<Page>, replace=false) => {
    setLimit(40);
    move({...page,pick:undefined,section:undefined,...next},replace);
  };
  const detail = useRef<HTMLDivElement>(null);
  const sidebar = useRef<HTMLDivElement>(null);
  const previous = useRef<string>(undefined);
  const count = Math.max(limit,selected ? rows.findIndex(r=>r.item===selected)+1 : 0);
  useEffect(()=>{
    if (page.pick) {
      previous.current=page.pick;
      detail.current?.focus({preventScroll:true});
      sidebar.current?.querySelector('[aria-current="true"]')?.scrollIntoView({block:"nearest"});
    } else if (previous.current) {
      const row = [...sidebar.current?.querySelectorAll<HTMLButtonElement>("[data-id]") ?? []].find(r=>r.dataset.id===previous.current);
      row?.focus();
      previous.current=undefined;
    }
  },[page.pick]);
  const title = history ? msg("Миграции") : "ClickHouse";
  return <div className={"data-area"+(page.pick?" has-pick":"")}>
    <div className="data-side" ref={sidebar}>
      <div className="data-filters">
        <label><Icon name="search"/><input type="search" aria-label={(msg("Поиск ·")+" ")+title}
          placeholder={history?msg("Файл, таблица, поле…"):msg("Объект, источник, движок…")}
          value={page.match ?? ""} onChange={e=>filter({match:e.target.value},true)}
          onKeyDown={e=>{ if(e.key==="Enter" && rows[0]) move({...page,pick:rows[0].item.id}); }}/></label>
        {(projects.length>0 || page.project) && <Select label={msg("Проект данных")} value={page.project ?? ""}
          onChange={e=>filter({project:e.target.value,root:undefined})}>
          <option value="">{msg("Все проекты")}</option>
          {projects.map(id=><option key={id} value={id}>{id}</option>)}
        </Select>}
        {page.root && <Button className="data-root" aria-label={msg("Снять фильтр таблицы")} onClick={()=>filter({root:undefined})}>
          <Icon name="read"/>{catalog.nodes.get(page.root)?.label ?? msg("Неизвестная таблица")}<Icon name="close"/></Button>}
        <Select label={history?msg("Отбор миграций"):msg("Вид объекта")} value={page.status ?? ""} onChange={e=>filter({status:e.target.value})}>
          {history ? <>
            <option value="">{msg("Все миграции")}</option>
            <optgroup label={msg("При применении")}>
              <option value="removed">{msg("С удалением")}</option><option value="create">{msg("Создание")}</option>
              <option value="alter">{msg("Изменение")}</option><option value="index">{msg("Индексы")}</option>
              <option value="insert">{msg("Добавление записей")}</option>
              <option value="unknown">{msg("Не распознано")}</option>
            </optgroup>
            <option value="rollback">{msg("С описанным откатом")}</option>
          </> : <><option value="">{msg("Все объекты")}</option><option value="table">{msg("Таблицы")}</option>
            <option value="materialized_view">{msg("Материализованные представления")}</option></>}
        </Select>
        {history && <IconButton variant="outline" label={msg("Изменить порядок файлов")} name="sort" aria-pressed={page.direction==="desc"}
          onClick={()=>filter({direction:page.direction==="desc" ? undefined : "desc"})}/>}
      </div>
      <div className="data-counter" role="status">
        <span>{history ? (msg("По пути файла")+" ")+(page.direction==="desc"?"↓":"↑") : msg("По названию")}</span><strong>{rows.length}{" "+msg("из")+" "}{list.length}</strong>
      </div>
      <div className="data-list" key={[page.match,page.status,page.direction,page.project,page.root].join("|")}>
        {rows.slice(0,count).map(({item})=>
          <Button key={item.id} data-id={item.id} aria-current={item===selected} onClick={()=>move({...page,pick:item.id,section:undefined})}>
            <Icon name={history?"file":item.type==="table"?"read":"handler"}/>
            <span><strong>{item.label}</strong>{item.project && <small>{item.project}</small>}<small>{summary(item)}</small></span><Icon name="right"/>
          </Button>)}
        {rows.length>count && <Button variant="link" onClick={()=>setLimit(count+40)}>{msg("Показать ещё")}</Button>}
        {!rows.length && <div className="lib-empty">{list.length ? <>{msg("Ничего не найдено.")}<Button variant="link" onClick={reset}>{msg("Сбросить фильтры")}</Button></>
          : history ? msg("В снимке нет миграций.") : msg("В снимке нет объектов ClickHouse.")}</div>}
      </div>
    </div>
    <div className="data-detail" key={selected?.id} ref={detail} tabIndex={-1}>
      <Button className="data-back" variant="link" onClick={()=>move({...page,pick:undefined,section:undefined})}><Icon name="left"/>{msg("К списку")}</Button>
      {selected ? <>
        <div className="data-title"><div>{selected.project && <small>{selected.project}</small>}<h2>{selected.label}</h2>
          <small><Icon name="file" size={15}/>{selected.file ?? msg("Файл неизвестен")}{selected.line ? " · L"+selected.line : ""}</small></div>
          <Button variant="outline" title={msg("В каталоге")} aria-label={msg("В каталоге")} onClick={()=>props.visit(selected)}><Icon name="list"/><span>{msg("В каталоге")}</span></Button>
        </div>
        {history ? <Migration {...props} item={selected}/> : <ClickHouse {...props} item={selected} objects={list.map(r=>r.item)}/>}
      </> : page.pick ? <div className="lib-empty">{msg("Объект недоступен в этом списке.")}<Button variant="link" onClick={reset}>{msg("Открыть все")}</Button></div>
        : <div className="data-blank"><Icon name={history?"history":"bars"} size={32}/>{title}</div>}
    </div>
  </div>;
}

function Migration({ catalog, page, move, item }: DataProps & { item: Item }) {
  const phase = page.section==="down" ? "down" : "up";
  const facts = item.migration!;
  const up = forward(item), down = facts.operations.filter(o=>o.phase==="down");
  const ops = phase==="up" ? up : down;
  const warnings = ops.filter(removed).length;
  return <>
    <div className="data-phases">
      <Segments label={msg("Направление миграции")}>
        <Button aria-pressed={phase==="up"} onClick={()=>move({...page,pick:item.id,section:"up"})}>{msg("Применение ·")+" "}{up.length}</Button>
        <Button aria-pressed={phase==="down"} onClick={()=>move({...page,pick:item.id,section:"down"})}>{msg("Откат ·")+" "}{down.length}</Button>
      </Segments>
      <span className={"lib-type "+(facts.rollback==="detected"?"":"low")}>{rollback[facts.rollback]}</span>
    </div>
    {warnings>0 && <div className="data-warning"><Icon name="warn"/>{msg("Операций с удалением данных или структур ·")+" "}{warnings}</div>}
    {!ops.length && <p className="data-note">{phase==="up" ? msg("Операции применения не найдены.") :
      facts.rollback==="empty" ? msg("Раздел отката пуст.") : facts.rollback==="missing" ? msg("В этом файле не найден раздел отката.") : msg("Не удалось определить команды отката.")}</p>}
    {phase==="up" && ops.some(op=>op.action==="insert") &&
      <p className="data-note">{msg("Здесь показан код миграции. Применялась ли она к базе, можно проверить в журнале миграций.")}</p>}
    <ol className="data-steps" key={phase}>
      {ops.map((op,i)=>{
        const table = op.table && historyTable(catalog,item,op.table);
        return <li key={i} className={removed(op)?"is-removal":""}>
          <span className="data-number">{i+1}</span>
          <div className={page.root && table && table.id===page.root && matches(op,page.status) ? "data-op is-target" : "data-op"}>
            <div><span className="data-action">{op.change==="add" ? msg("Добавление") : op.change==="rename" ? msg("Переименование") : actions[op.action]}</span>{op.kind && " · "+kinds[op.kind]}<small>L{op.line}</small></div>
            {op.kind && <strong>{op.name ?? (op.kind==="table" ? op.table : undefined) ?? msg("Имя неизвестно")}</strong>}
            {op.columns?.length ? <small>{op.action==="insert" && <b>{msg("Заполняемые поля")} · </b>}{op.columns.join(", ")}</small> : null}
            {op.skipConflict && <small>{msg("При конфликте ключей существующая запись останется без изменений.")}</small>}
            {op.table && (table ? <Button variant="link" onClick={()=>move({tab:"data",root:table.id,project:item.project})}>
              <Icon name="read"/>{op.kind==="table" ? msg("На схеме") : op.table}<Icon name="right" size={14}/></Button>
              : <small>{op.kind!=="table" && op.table+" · "}{msg("Таблица не найдена на схеме")}</small>)}
          </div>
        </li>;
      })}
    </ol>
    <p className="data-note">{msg("Порядок взят из файла. Выполнение команд и возможность восстановить данные не проверялись.")}</p>
  </>;
}
