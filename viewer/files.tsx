import { msg } from "./i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CatalogIndex, Item } from "../src/core/impact";
import { fileContext, folderContents, parentFolder } from "../src/core/file-context";
import type { Page } from "./catalog";
import { Button, Select } from "./ui";
import { Icon } from "./icon";
import { kinds } from "./labels";
import "./files.css";

type Props={catalog:CatalogIndex;page:Page;move:(page:Page,replace?:boolean)=>void;visit:(item:Item,line?:number)=>void};
const name=(item:Item)=>item.type==="project" ? item.project ?? item.label : item.label.split("/").at(-1);
export function filePage(catalog:CatalogIndex,item:Item):Page {
  const parent=item.type==="file" ? parentFolder(catalog,item) : item;
  return {tab:"code",mode:"files",project:item.project,root:parent?.id,pick:item.type==="file" ? item.id : undefined};
}

export function Files(props:Props) {
  const {catalog,page,move}=props;
  const [limit,setLimit]=useState(50);
  const projects=useMemo(()=>[...catalog.nodes.values()].filter(n=>n.type==="project"),[catalog]);
  const root=page.root ? catalog.nodes.get(page.root) : projects.find(n=>n.project===page.project);
  const parent=root && parentFolder(catalog,root);
  const needle=page.match?.toLowerCase().trim();
  const items=useMemo(()=>{
    if (needle) return [...catalog.nodes.values()].filter(n=>n.type==="file" && (!page.project || n.project===page.project) &&
      (n.file ?? n.label).toLowerCase().includes(needle));
    if (!root) return page.root || page.project ? [] : projects;
    if (root.project!==page.project || (root.type!=="folder" && root.type!=="project")) return [];
    return folderContents(catalog,root);
  },[catalog,root,projects,page.project,page.root,needle]);
  const selected=page.pick ? items.find(n=>n.id===page.pick && n.type==="file") : items.find(n=>n.type==="file");
  const open=(n:Item)=>n.type==="file" ? move({...page,pick:n.id,section:undefined}) : move(filePage(catalog,n));
  const back=()=>move({...page,pick:undefined,section:undefined});
  const count=Math.max(limit,selected ? items.indexOf(selected)+1 : 0);
  const panel=useRef<HTMLDivElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const prior=useRef<string>(undefined);
  useEffect(()=>{
    if(page.pick) {
      panel.current?.focus({preventScroll:true});
      list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({block:"nearest"});
      prior.current=page.pick;
    } else if(prior.current) {
      [...list.current?.querySelectorAll<HTMLButtonElement>("[data-id]") ?? []].find(n=>n.dataset.id===prior.current)?.focus();
      prior.current=undefined;
    }
  },[page.pick]);
  return <div className={"data-area files"+(page.pick?" has-pick":"")}>
    <div className="data-side">
      <div className="data-filters">
        <div className="files-head"><h2>{msg("Файлы")}</h2><Button variant="link" onClick={()=>move({tab:"code",project:page.project})}>
          <Icon name="list"/>{msg("Каталог")}</Button></div>
        {projects.some(n=>n.project) && <Select label={msg("Проект файлов")} value={page.project ?? ""}
          onChange={e=>move({tab:"code",mode:"files",project:e.target.value})}>
          <option value="">{msg("Все проекты")}</option>{projects.map(n=><option key={n.id} value={n.project}>{n.project}</option>)}
        </Select>}
        <label><Icon name="search"/><input type="search" aria-label={msg("Поиск файлов")} value={page.match ?? ""} placeholder={msg("Имя или путь файла…")}
          onChange={e=>{setLimit(50);move({...page,match:e.target.value,pick:undefined,section:undefined},true);}}
          onKeyDown={e=>{if(e.key==="Enter" && items[0]) open(items[0]);}}/></label>
        {root && !needle && <Button className="data-root" disabled={!parent && !root.project} onClick={()=>
          parent ? open(parent) : move({tab:"code",mode:"files"})}>
          <Icon name={parent || root.project?"left":"folder"}/>{root.type==="project"?name(root):root.label}</Button>}
      </div>
      <div className="data-counter" role="status"><span>{needle?msg("Найдено файлов"):root?msg("Содержимое папки"):msg("Проекты")}</span><strong>{items.length}</strong></div>
      <div className="data-list" key={JSON.stringify([root?.id,needle])} ref={list}>
        {!items.length && <div className="files-blank">{msg("Папки и файлы не найдены.")}<Button variant="link" onClick={()=>move({tab:"code",mode:"files"})}>{msg("К началу")}</Button></div>}
        {items.slice(0,count).map(item=><Button key={item.id} data-id={item.id} aria-current={item===selected} onClick={()=>open(item)}>
          <Icon name={item.type==="file"?"file":"folder"}/><span>{name(item)}{needle && <small>{item.file}</small>}</span><Icon name="right"/>
        </Button>)}
        {items.length>count && <Button variant="link" onClick={()=>setLimit(count+50)}>{msg("Показать ещё")}</Button>}
      </div>
    </div>
    <div className="data-detail" key={selected?.id} ref={panel} tabIndex={-1}>
      <Button variant="link" className="data-back" onClick={back}><Icon name="left"/>{msg("К списку")}</Button>
      {selected ? <FileDetails {...props} file={selected}/> : <div className="files-blank">
        <Icon name="folder" size={32}/>{page.pick?msg("Файл недоступен в этой области."):msg("Выберите файл, чтобы увидеть объявления, вызовы и точки входа.")}</div>}
    </div>
  </div>;
}

function FileDetails({catalog,page,move,visit,file}:Props & {file:Item}) {
  const context=useMemo(()=>fileContext(catalog,file),[catalog,file]);
  const sections=[
    ["declarations",msg("Объявления"),context.declarations.length+context.methods.length],
    ["calls",msg("Вызовы"),context.callers.length],
    ["processes",msg("Входы"),context.processes.length],
    ["imports",msg("Импорты"),context.imports.length+context.importers.length],
  ] as const;
  const selected=sections.find(([key])=>key===page.section)?.[0] ?? "declarations";
  const [limit,setLimit]=useState(30);
  const group=(label:string,nodes:Item[])=>nodes.length ? <>
    <h3>{label}<small>{nodes.length}</small></h3>
    {nodes.slice(0,limit).map(item=><Button className="lib-row" key={item.id} onClick={()=>
      item.type==="file" ? move(filePage(catalog,item)) : visit(item,item.type==="method"?item.line:undefined)}>
      <Icon name={item.type==="method"?"call":"file"}/>
      <span>{item.label}<small>{[kinds[item.type] ?? item.type,item.project,item.line && "L"+item.line].filter(Boolean).join(" · ")}</small></span>
      <Icon name="right"/></Button>)}
    {nodes.length>limit && <Button variant="link" onClick={()=>setLimit(limit+30)}>{msg("Показать ещё")}</Button>}
  </> : null;
  return <>
    <div className="files-head"><div><h2>{name(file)}</h2><small>{file.file}</small></div>
      <Button variant="outline" onClick={()=>move({tab:"all",id:file.id,impact:"1"})}><Icon name="path"/>{msg("Что затронет")}</Button>
    </div>
    <div className="files-tabs">{sections.map(([id,label,count])=><Button key={id} aria-pressed={selected===id}
      onClick={()=>{setLimit(30);move({...page,pick:file.id,section:id});}}>{label}<b>{count}</b></Button>)}</div>
    <section className="file-info">
      {selected==="declarations" && <>
        {group(msg("Объявлено в файле"),context.declarations)}{group(msg("Методы"),context.methods)}
        {!context.declarations.length && <p>{msg("Объявлений в снимке нет. Проверьте импорты или откройте карточку файла.")}</p>}
      </>}
      {selected==="calls" && <>
        <p>{msg("Прямые вызовы по коду. Импорт сам по себе вызов не подтверждает.")}</p>
        {context.callers.slice(0,limit).map(({caller,target,lines},i)=><Button className="lib-row" key={i}
          onClick={()=>visit(caller,lines[0] ?? caller.line)}><Icon name="call"/><span>{caller.label} → {target.label}
            <small>{[caller.file,...lines.map(n=>"L"+n)].join(" · ")}</small></span><Icon name="right"/></Button>)}
        {context.callers.length>limit && <Button variant="link" onClick={()=>setLimit(limit+30)}>{msg("Ещё вызовы")}</Button>}
        {!context.callers.length && <small>{msg("Вызовов не найдено.")}</small>}
      </>}
      {selected==="processes" && <>
        <p>{msg("Точки входа, от которых можно дойти до объявлений файла по статическим связям.")}</p>
        {group(msg("Связанные процессы"),context.processes)}
        {!context.processes.length && <small>{msg("Точек входа в пределах обхода не найдено.")}</small>}
        {!!context.warnings.length && <small>{msg("Результат ограничен. Подробности в разделе «Что затронет».")}</small>}
      </>}
      {selected==="imports" && <>
        {group(msg("Кто импортирует файл"),context.importers)}{group(msg("Что импортирует файл"),context.imports)}
        {!context.importers.length && !context.imports.length && <p>{msg("Импорты в снимке не найдены.")}</p>}
      </>}
    </section>
    <div className="files-actions">
      <Button variant="link" onClick={()=>visit(file)}><Icon name="file"/>{msg("Карточка файла")}</Button>
      <Button variant="link" onClick={()=>move({tab:"map",root:file.id})}><Icon name="map"/>{msg("На карте")}</Button>
    </div>
  </>;
}
