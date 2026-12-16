import { msg } from "./i18n";
import type { DataProps as Props } from "./data-workspace";
import { TableRequests } from "./table-requests";
import { Graphic, focusPanel } from "./graphic";
import { useEffect, useMemo, useRef, useState } from "react";
import { indexDatabase, tableAccess, type TableInfo, type TableLink } from "../src/core/database";
import { Button, IconButton, Segments } from "./ui";
import { Icon } from "./icon";
import { Erd } from "./erd";
import { origin, qualified, spokenTable, TablePicker } from "./table-picker";
import "./database.css";

type Tables=Map<string,TableInfo>;
const sections=[["links",msg("Связи")],["columns",msg("Поля")],["keys",msg("Ключи")],["code",msg("Код")]] as const;
const keyNames:Record<string,string>={primary_key:msg("Первичный ключ"),id:msg("Первичный ключ"),unique:msg("Уникальность"),check:msg("Проверка"),foreign_key:msg("Внешний ключ")};
const describe=(link:TableLink)=>link.kind==="fk"?msg("Внешний ключ"):link.kind==="association"?msg("Ассоциация ORM"):msg("Поля уточняются");
const columns=(values:string[])=>values.length?values.join(", "):msg("поля неизвестны");
const peer=(r:TableLink,t:TableInfo)=>r.from===t.item.id?r.to:r.from;
const direction=(link:TableLink,table:TableInfo)=>link.from===link.to?msg("На себя"):link.to===table.item.id?msg("Входящая"):msg("Исходящая");

function LinkDetail({link,tables,table,follow}:{link:TableLink;tables:Tables;table:TableInfo;follow:(t:TableInfo)=>void}) {
  const from=tables.get(link.from)!,to=tables.get(link.to)!;
  const neighbor=tables.get(peer(link,table))!;
  return <div className="db-fact">
    <div className={"lib-type"+(link.kind==="fk"?"":" medium")}>{describe(link)}</div> {direction(link,table)}
    {link.kind==="association" ? <p>{msg("Свойство")+" "}{link.property || msg("модели")}{" "+msg("описывает связь объектов без собственного FK.")}</p> :
      <p><strong>{from.name}</strong> · {columns(link.source)}<br/>→ <strong>{to.name}</strong> · {columns(link.target)}</p>}
    <small>{[link.orm?.toUpperCase(),link.name,link.onDelete && "ON DELETE "+link.onDelete,link.onUpdate && "ON UPDATE "+link.onUpdate].filter(Boolean).join(" · ")}</small>
    {link.orm && link.orm!=="sql" && link.kind==="fk" && <small>{msg("Ключ следует из ORM. Состояние базы не проверено.")}</small>}
    {neighbor!==table && <Button variant="link" onClick={()=>follow(neighbor)}><Icon name="center"/>{msg("К таблице")+" "}{qualified(neighbor)}</Button>}
  </div>;
}

function Access({catalog,table,visit,move,page,index,choose}:Props & {table:TableInfo}) {
  const access=useMemo(()=>tableAccess(catalog,table.item.id),[catalog,table]);
  const [limit,setLimit]=useState(30);
  return <>
    <TableRequests table={table.item.id} {...{index,choose,page,move}}/>
    <h3>{msg("Места в коде")}</h3>
    <small>{msg("Включая обращения без известного запроса. Выберите метод, чтобы открыть строку.")}</small>
    {(["reads","writes"] as const).map(type=>{
      const rows=access.filter(a=>a.type===type);
      return <section key={type}>
        <h3>{type==="reads"?msg("Чтение"):msg("Запись")}<small>{rows.length}</small></h3>
        {!rows.length && <small>{msg("В снимке нет прямых обращений этого типа.")}</small>}
        {rows.slice(0,limit).map((a,i)=><div className="db-access" key={i}>
          <Button className="lib-row" onClick={()=>visit(a.item,a.lines?.[0]??a.item.line)}>
            <span>{a.item.label}
              <small>{[a.operation,a.inferred && msg("предположение")].filter(Boolean).join(" · ")}</small>
              <small>{a.item.file}{a.lines?.length && " · L"+a.lines[0]}</small></span><Icon name="right"/>
          </Button>
          {a.lines?.slice(1).map((line,j)=><Button key={j} variant="link" onClick={()=>visit(a.item,line)}>{msg("Строка")+" "}{line}</Button>)}
        </div>)}
        {rows.length>limit && <Button variant="link" onClick={()=>setLimit(limit+30)}>{msg("Ещё обращения")}</Button>}
      </section>;
    })}
    <Button variant="outline" onClick={()=>move({tab:"data",id:table.item.id,impact:"1"})}>{msg("Все пути влияния")}<Icon name="right"/></Button>
    <small>{msg("Вызовы по исходному коду. Фактическое выполнение не проверено.")}</small>
  </>;
}

function Fields({table,visit}:{table:TableInfo;visit:Props["visit"]}) {
  const [term,setTerm]=useState("");
  const [limit,setLimit]=useState(40);
  const query=term.trim().toLowerCase();
  const matches=table.columns.filter(c=>!query || [c.name,c.type,c.property,
    ...c.definitions?.flatMap(item=>[item.storage?.type,item.storage?.property]) ?? []].some(v=>v?.toLowerCase().includes(query)));
  const foreign=new Set(table.links.filter(l=>l.from===table.item.id && l.kind==="fk").flatMap(l=>l.source));
  return <>
    <h3>{msg("Поля")}<small>{matches.length}{" "+msg("из")+" "}{table.columns.length}</small></h3>
    {table.columns.length>8 && <label className="db-search"><Icon name="search"/><input type="search" aria-label={msg("Поиск по полям")}
      placeholder={msg("Поле или тип")} value={term} onChange={e=>{setTerm(e.target.value);setLimit(40);}}/></label>}
    {!table.columns.length && <p>{msg("Определения полей не найдены в снимке.")}</p>}
    {!matches.length && !!term && <Button variant="link" onClick={()=>setTerm("")}>{msg("Очистить поиск")}</Button>}
    {matches.slice(0,limit).map(c=><div key={c.item.id}>
      <Button className="lib-row" onClick={()=>visit(c.item)}>
      <span>{c.name}
        <small>{[c.type??msg("Тип неизвестен"),c.primary && "PK",foreign.has(c.name) && "FK",c.unique && "UNIQUE",
          c.nullable===false?"NOT NULL":c.nullable?"NULL":undefined].filter(Boolean).join(" · ")}</small>
        {c.property && c.name!==c.property && <small>{msg("В модели ·")+" "}{c.property}</small>}
      </span><Icon name="right"/>
      </Button>
      {c.definitions && <details className="db-definitions">
        <summary>{msg("Источники поля ·")+" "}{c.definitions.length}</summary>
        {c.definitions.map(item=><Button variant="link" key={item.id} onClick={()=>visit(item,item.line)}>
          <Icon name="file" size={15}/><span>{item.storage?.type ?? msg("Тип неизвестен")}
            <small>{item.file ?? item.label}{item.line && " · L"+item.line}</small></span>
        </Button>)}
      </details>}
    </div>)}
    {matches.length>limit && <Button variant="link" onClick={()=>setLimit(limit+40)}>{msg("Ещё поля")}</Button>}
  </>;
}

function Keys({table,visit}:{table:TableInfo;visit:Props["visit"]}) {
  const flags=table.columns.filter(c=>c.primary || c.unique);
  return <>
    <h3>{msg("Ограничения")}<small>{table.keys.length}</small></h3>
    {table.keys.map(k=><Button key={k.item.id} className="lib-row" onClick={()=>visit(k.item)}>
      <span>{k.name}<small>{[keyNames[k.kind??""]??k.kind,k.columns.join(", ")].filter(Boolean).join(" · ")}</small></span>
      <Icon name="right"/></Button>)}
    {!table.keys.length && <small>{msg("Отдельные ограничения не найдены.")}</small>}
    {!!flags.length && <><h3>{msg("Ключевые поля")}</h3>{flags.map(c=><Button key={c.item.id} className="lib-row" onClick={()=>visit(c.item)}>
      <span>{c.name}<small>{[c.primary && msg("Первичный ключ"),c.unique && msg("Уникальность")].filter(Boolean).join(" · ")}</small></span>
      <Icon name="right"/></Button>)}</>}
    <h3>{msg("Индексы")}<small>{table.indexes.length}</small></h3>
    {table.indexes.map(k=><Button key={k.item.id} className="lib-row" onClick={()=>visit(k.item)}>
      <span>{k.name}<small>{[k.unique && "UNIQUE",k.type,columns(k.columns)].filter(Boolean).join(" · ")}</small></span>
      <Icon name="right"/></Button>)}
    {!table.indexes.length && <small>{msg("Индексы в снимке не найдены.")}</small>}
  </>;
}

function defaultTable(list:TableInfo[]) {
  return list.find(t=>t.links.some(l=>l.kind==="fk" && l.from===t.item.id && l.to!==l.from) && t.columns.length>=3) ??
    list.find(t=>t.links.some(l=>l.kind==="fk")) ?? list.find(t=>t.columns.length) ?? list[0];
}

// The catalog is immutable for a snapshot. Returning from a method or the
// map can reuse its tables without retaining the previous report.
const tableIndexes=new WeakMap<Props["catalog"],ReturnType<typeof indexDatabase>>();
export function Database({page,catalog,move,visit,index,choose}:Props) {
  const tables=useMemo(()=>{
    const existing=tableIndexes.get(catalog);
    if (existing) return existing;
    const next=indexDatabase(catalog);
    tableIndexes.set(catalog,next);
    return next;
  },[catalog]);
  const all=useMemo(()=>Array.from(tables.values()),[tables]);
  const list=useMemo(()=>all.filter(t=>!page.project || t.item.project===page.project),[all,page.project]);
  const table=page.root?tables.get(page.root):defaultTable(list);
  const [picker,setPicker]=useState(false);
  const [limit,setLimit]=useState(32);
  const panel=useRef<HTMLDivElement>(null);
  const root=useRef<HTMLDivElement>(null);
  const section=page.section??"links";
  const links=table?.links??[];
  const link=page.pick?links.find(l=>l.id===page.pick):links.find(l=>l.kind==="fk")??links[0];
  useEffect(()=>{
    if(panel.current) panel.current.scrollTop=0;
    if(root.current) root.current.scrollTop=0;
  },[table,link]);
  useEffect(()=>{
    if(panel.current) panel.current.scrollTop=0;
    if(section==="code") panel.current?.scrollIntoView({block:"start"});
  },[section,table]);
  const show=(t:TableInfo,view?:string,pick?:string,project=page.project)=>{
    setPicker(false);
    move({tab:"data",root:t.item.id,project,section:view,pick});
  };
  const inspect=(view:string)=>{
    if(table) show(table,view,link?.id);
    if(panel.current) panel.current.scrollTop=0;
    requestAnimationFrame(()=>panel.current?.scrollIntoView({block:"start"}));
  };
  const select=(l:TableLink)=>{
    if(root.current) root.current.scrollTop=0;
    if(panel.current) panel.current.scrollTop=0;
    if(table) show(table,"links",l.id);
  };
  const activeTable=table && (!page.project || table.item.project===page.project) ? table : undefined;
  const related=link && activeTable && tables.get(peer(link,activeTable));
  return <div className="db-screen" ref={root}>
    <span className="sr-only" role="status" aria-atomic="true">
      {activeTable ? <>{msg("Таблица")+" "}{spokenTable(activeTable)}. {link && related ?
        <>{msg("Связь")+" "}{links.indexOf(link)+1}{" "+msg("из")+" "}{links.length}. {direction(link,activeTable)}. {describe(link)}. {qualified(related)}.</> :
        links.length ? msg("Связь недоступна.") : msg("Связей нет.")}</> : msg("Таблица недоступна.")}
    </span>
    <div className="db-toolbar">
      <Button variant="outline" className="db-lookup" aria-haspopup="dialog" aria-label={msg("Выбрать таблицу")} onClick={()=>setPicker(true)}>
        <Icon name="search"/><strong>{table?qualified(table):msg("Выбрать таблицу")}</strong><span>{msg("Таблиц")+" "}{list.length}</span>
      </Button>
      <Button variant="outline" onClick={()=>move({tab:"data",mode:"list",project:page.project})}><Icon name="list"/>{msg("Все объекты")}</Button>
      {links.length>1 && <div className="db-pager">
        <IconButton name="left" label={msg("Предыдущая связь")} onClick={()=>select(links[((link?links.indexOf(link):0)+links.length-1)%links.length])}/>
        <span>{msg("Связь")+" "}{link?links.indexOf(link)+1:"—"}{" "+msg("из")+" "}{links.length}</span>
        <IconButton name="right" label={msg("Следующая связь")} onClick={()=>select(links[link?(links.indexOf(link)+1)%links.length:0])}/>
      </div>}
    </div>
    {table && (!page.project || table.item.project===page.project) ? <>
      <Graphic label={msg("К сведениям о таблице")} onRead={()=>focusPanel(panel.current)}>
      <Erd table={table} link={link} from={link?tables.get(link.from)!:table} to={link?tables.get(link.to):undefined}
        visit={visit} fields={t=>{
          show(t,"columns",link?.id);
          requestAnimationFrame(()=>panel.current?.scrollIntoView({block:"start"}));
        }}
        focus={t=>t===table?visit(t.item):show(t,"links",link?.id)} select={()=>inspect("links")}/>
      </Graphic>
      <div ref={panel} tabIndex={-1} className="db-panel" role="region" aria-label={msg("Сведения о таблице")}>
        <div className="db-heading">
          <div><small>{origin(table)}</small><h2>{table.name}</h2></div>
          <IconButton variant="outline" name="file" label={msg("Открыть карточку таблицы")} onClick={()=>visit(table.item)}/>
        </div>
        {table.model && table.model!==table.name && <small>{msg("Модель ·")+" "}{table.model}</small>}
        {!page.root && <p className="db-hint">{msg("Для примера открыта одна таблица. Найдите нужную по имени или полю в поиске таблиц. PK — первичный ключ, FK — ссылка на другую таблицу.")}</p>}
        <Segments label={msg("О таблице")}>
          {sections.map(([id,name])=><Button key={id} aria-pressed={section===id} onClick={()=>inspect(id)}>{name}</Button>)}
        </Segments>
        {section==="columns" ? <Fields key={table.item.id} {...{table,visit}}/> :
          section==="keys" ? <Keys {...{table,visit}}/> :
          section==="code" ? <Access key={table.item.id} {...{catalog,table,visit,move,page,index,choose}}/> :
          <>
            <Button variant="outline" className="db-show-access" onClick={()=>inspect("code")}>
              <Icon name="path"/>{msg("Кто читает и меняет данные")}<Icon name="right"/>
            </Button>
            {link && <LinkDetail {...{table,link,tables}} follow={t=>show(t,"links",link.id)}/>}
            {!link && <p>{page.pick?msg("Выбранной связи в снимке нет."):msg("Связи с другими таблицами в снимке не найдены.")}</p>}
            {!!links.length && <><h3>{msg("Связи таблицы")}<small>{links.length}</small></h3>
              {links.slice(0,limit).map(l=><Button key={l.id} className="lib-row" aria-pressed={link===l} onClick={()=>select(l)}>
                <Icon name={l.from===table.item.id?"right":"left"}/>
                <span>{qualified(tables.get(peer(l,table))!)}
                  <small>{direction(l,table)} · {l.kind==="fk"?columns(l.source)+" → "+columns(l.target):describe(l)}</small>
                </span></Button>)}
              {links.length>limit && <Button variant="link" onClick={()=>setLimit(limit+40)}>{msg("Ещё связи")}</Button>}
            </>}
          </>}
        <div className="db-foot">
          <Button variant="link" onClick={()=>move({tab:"data",mode:"migrations",root:table.item.id,project:table.item.project})}><Icon name="history"/>{msg("История таблицы")}</Button>
          {table.item.clickhouse && <Button variant="link" onClick={()=>move({tab:"data",mode:"clickhouse",pick:table.item.id,project:table.item.project})}><Icon name="bars"/>{msg("Параметры ClickHouse")}</Button>}
          <Button variant="link" onClick={()=>move({tab:"path",from:table.item.id})}><Icon name="path"/>{msg("Путь отсюда")}</Button>
          <Button variant="link" onClick={()=>move({tab:"map",root:table.item.id})}><Icon name="map"/>{msg("На карте")}</Button>
        </div>
        {table.item.file && <small>{table.item.file}</small>}
      </div>
    </> : <div className="lib-empty">{page.root?msg("Таблица недоступна в этой области."):msg("Таблицы в этой области не найдены.")}
      <Button variant="link" onClick={()=>move({tab:"data",mode:"list"})}>{msg("Открыть каталог данных")}</Button></div>}
    {picker && <TablePicker tables={all} project={page.project} close={()=>setPicker(false)}
      onPick={(t,scope)=>show(t,undefined,undefined,scope??"")}/>}
  </div>;
}
