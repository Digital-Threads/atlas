import { useMemo } from "react";
import type { Item } from "../src/core/impact";
import type { Page, Move } from "./catalog";
import { msg } from "./i18n";
import { Icon } from "./icon";
import { Button } from "./ui";
import { declaredModule, kinds } from "./labels";

type Props={clients?:boolean;items:Item[];page:Page;move:Move;search?:()=>void;workspace:boolean};
type Task={name:Parameters<typeof Icon>[0]["name"];title:string;hint:string;run:()=>void;css?:string;label?:string};

// Offer only destinations the selected project can actually answer.
export function StartHere({items,page,move,search,workspace,clients}:Props) {
  const {project,app}=page;
  const {modules,tables,background,files,examples}=useMemo(()=>{
    const modules=items.filter(declaredModule);
    const tables=items.filter(item=>item.type==="table");
    const files=items.filter(item=>item.type==="file");
    const background=items.filter(item=>item.grpc || ["scheduled_job","queue","message_topic","rpc_contract"].includes(item.type));
    const entry=items.find(n=>n.type==="route" && /^GET \/[\w-]+\/[\w/-]+$/.test(n.label) && !/health|metrics|readyz/i.test(n.label)) ??
      items.find(n=>n.type==="route" && /^GET /.test(n.label) && !/[:{}]/.test(n.label)) ??
      items.find(n=>n.type==="graphql_operation" || n.type==="route") ?? background[0];
    const controller=items.find(item=>item.type==="controller" && item.file===entry?.file);
    const exampleModule=modules.find(m=>m.label!=="AppModule" && m.file && m.file.split("/").length>1) ?? modules[0];
    const examples=[entry,controller??exampleModule,tables[0]??files[0]].filter((item):item is Item=>!!item);
    return {modules,tables,files,background,examples};
  },[items]);
  const tasks:Task[]=[];
  if (modules.length) tasks.push({name:"box",css:"dashboard-modules",title:msg("Изучить модуль"),
    hint:msg("Найти его запросы, классы и зависимости"),run:()=>move({tab:"modules",project})});
  if (search) tasks.push({name:"handler",css:"search find-route",title:msg("Проследить запрос"),label:msg("Поиск маршрута"),
    hint:msg("От адреса или метода до данных и ответа"),run:search});
  if (background.length && (!search || !modules.length)) tasks.push({name:"clock",title:background.every(item=>item.type==="scheduled_job") ? msg("Найти фоновую задачу") : msg("Изучить обработчики"),
    hint:msg("Что запускает обработчик и где его код"),run:()=>move({tab:"flows",project,type:background.every(item=>item.type===background[0].type) ? background[0].type : undefined})});
  if(clients)tasks.push({name:"grid",title:msg("От экрана до данных"),hint:msg("Найти запросы React и перейти на сервер"),run:()=>move({tab:"home",mode:"clients",project})});
  if (tables.length) tasks.push({name:"read",title:msg("Проверить таблицу"),
    hint:msg("Кто читает или меняет данные"),run:()=>move({tab:"data",project})});
  if(workspace) tasks.push({name:"map",title:msg("Карта проектов"),hint:msg("Какие сервисы связаны между собой"),
    run:()=>move({tab:"map",mode:"projects",project})});
  if(tasks.length<3 && files.length) tasks.push({name:"folder",title:msg("Открыть исходники"),
    hint:msg("Найти файл и связанные с ним объекты"),run:()=>move({tab:"code",mode:"files",project})});
  if(!tasks.length) return null;
  return <section className="first-actions" aria-label={msg("С чего начать")}>
    <div className="start-title">
      <h2>{msg("Что хотите узнать?")}</h2>
      <p>{msg("Atlas показывает возможные связи по коду. Выполнение зависит от условий запуска.")}</p>
    </div>
    <div className="dashboard-start">
      {tasks.map(({name,title,hint,run,css,label})=><Button className={css} key={name} onClick={run} aria-label={label}>
        <i><Icon name={name} size={20}/></i><span><strong>{title}</strong><small>{hint}</small></span><Icon name="right" size={15}/>
      </Button>)}
    </div>
    {!!examples.length && <div className="search-samples">
      <span><Icon name="search" size={15}/>{msg("Попробуйте поиск")}</span>
      {examples.map(n=>{
        const query=n.type==="file" ? n.name || n.label : n.label;
        return <Button key={n.id} variant="link" title={kinds[n.type]+" · "+query}
          onClick={()=>move({tab:"all",project,query,app:n.type==="route" || n.type==="graphql_operation"?app:undefined})}>
          <span>{query}</span>
        </Button>;
      })}
    </div>}
  </section>;
}
