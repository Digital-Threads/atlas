import { useMemo, useRef } from "react";
import { requestEntry, type RequestIndex } from "../src/core/request-flow";
import { gapTitles, explainGap } from "./scene";
import { requestEffects, type MissingCall, type RequestEffect } from "../src/core/request-effects";
import type { CatalogIndex, Item } from "../src/core/impact";
import type { Entry } from "./module-entries";
import type { Page } from "./catalog";
import { msg } from "./i18n";
import { Icon } from "./icon";
import { Button, SearchField } from "./ui";
import { kinds } from "./labels";
import { testBasis } from "./impact";

const actions={write:msg("Запись"),read:msg("Чтение"),publish:msg("Сообщение"),external:msg("Внешний API"),call:msg("Между сервисами")};
type Use={entry:Entry; hit:RequestEffect};
type Resource={key:string;kind:keyof typeof actions;name:string;project?:string;uses:Use[]};

function resources(index:RequestIndex,catalog:CatalogIndex,entries:Entry[]) {
  const groups=new Map<string,Resource>();
  const missing:(Entry & {calls:MissingCall[]})[]=[];
  for(const entry of entries) {
    const route=requestEntry(index,entry.item.id);
    const matches=route?.handlers.filter(h=>h.target===entry.method.id);
    if (matches?.length!==1 || (matches[0].gap && matches[0].gap.kind!=="preview")) {missing.push({...entry,calls:[]});continue;}
    const calls=new Map<MissingCall["action"],MissingCall>();
    const {effects,unresolved}=requestEffects(index,entry.method.id,undefined,calls);
    if(unresolved) missing.push({...entry,calls:[...calls.values()]});
    for(const hit of effects) {
      const {kind,target,label,remote}=hit.action;
      if (kind==="config") continue;
      const key=JSON.stringify([kind,target,remote?.operation]);
      let resource=groups.get(key);
      if(!resource) {
        resource={key,kind,name:remote?.operation ?? label,project:catalog.nodes.get(target)?.project,uses:[]};
        groups.set(key,resource);
      }
      resource.uses.push({entry,hit});
    }
  }
  const order=Object.keys(actions);
  return {missing,groups:[...groups.values()].sort((a,b)=>order.indexOf(a.kind)-order.indexOf(b.kind) || a.name.localeCompare(b.name))};
}

function testsFor(catalog:CatalogIndex,owners:Item[]) {
  const subjects=new Set(owners.map(n=>n.id));
  for(const owner of owners) for(const link of catalog.outgoing.get(owner.id) ?? [])
    if(link.type==="has_method") subjects.add(link.to);
  const tests=new Map<string,{test:Item;matches:Set<string>}>();
  for (const id of subjects) for(const link of catalog.incoming.get(id) ?? []) {
    if(link.type!=="tests") continue;
    const test=catalog.nodes.get(link.from);
    if(test?.type!=="test") continue;
    const row=tests.get(test.id) ?? {test,matches:new Set<string>()};
    const name=catalog.nodes.get(id)?.label;
    for(const site of link.testSites ?? [{basis:"unknown" as const,line:undefined}])
      row.matches.add([name,testBasis[site.basis],site.line && "L"+site.line].filter(Boolean).join(" · "));
    tests.set(test.id,row);
  }
  return [...tests.values()];
}

export function ModuleEffects({catalog,index,entries,owners,page,change,open,visit}:{
  catalog:CatalogIndex;index:RequestIndex;entries:Entry[];owners:Item[];page:Page;change:(next:Partial<Page>)=>void;
  open:(id:string,handler:string,via?:number[])=>void;visit:(item:Item,line?:number)=>void;
}) {
  const input=useRef<HTMLInputElement>(null);
  const {groups,missing}=useMemo(()=>resources(index,catalog,entries),[index,catalog,entries]);
  const tests=useMemo(()=>testsFor(catalog,owners),[catalog,owners]);
  const query=page.resource?.trim().toLowerCase();
  const visible=groups.filter(r=>!query || r.name.toLowerCase().includes(query));
  return <div className="module-effects">
    <p>{msg("Здесь собраны данные по всем точкам входа модуля. Выберите ресурс и обработчик, чтобы увидеть путь до строки вызова.")}</p>
    {!!missing.length && <details className="module-missing">
      <summary>{msg("Есть неразобранные вызовы или обработчики. Затронуто точек входа")} · {missing.length} / {entries.length}</summary>
      {missing.map(({item,method,calls})=><details key={JSON.stringify([item.id,method.id])}>
        <summary>{item.label} · {method.label}</summary>
        {calls.map(({owner,action},i)=>{
          const caller=catalog.nodes.get(owner);
          return <div key={i}>
            <strong>{action.label} · {gapTitles[action.gap!.kind]}</strong>
            <p>{explainGap(action.gap!)}</p>
            <Button variant="link" onClick={()=>visit(caller ?? method,caller ? action.site.startLine : undefined)}>
              <Icon name="file"/>{action.site.file} · L{action.site.startLine}</Button>
          </div>;
        })}
        {!calls.length && <p>{msg("Проверьте регистрацию и объявление обработчика.")} {method.file} · L{method.line ?? "?"}</p>}
        <Button className="lib-row"
        onClick={()=>requestEntry(index,item.id)?.handlers.filter(h=>h.target===method.id).length===1 ?
          open(item.id,method.id) : visit(method)}>
        <span><strong>{item.label}</strong><small>{method.label}</small></span><Icon name="right"/>
      </Button></details>)}
    </details>}
    {groups.length>0 ? <>
      <SearchField label={msg("Поиск ресурса")} placeholder={msg("Таблица, событие или API")} input={input}
        value={page.resource ?? ""} change={resource=>change({resource,sample:undefined})}/>
      <p role="status">{msg("Найдено")} · {visible.length}</p>
      {visible.map(({name,key,kind,project,uses})=>{
        const expanded=key===page.sample;
        return <div className="module-effect" key={key}>
          <Button className="lib-row" aria-expanded={expanded} onClick={()=>change({sample:expanded ? undefined : key})}>
            <span><small>{actions[kind]}{project && " · "+project}</small>
              <strong>{name}</strong><small>{msg("Примеры путей")} · {uses.length}</small></span>
            <Icon name="right"/>
          </Button>
          {expanded && <div>
            {kind==="write" && <p>{msg("Вызов записи в коде не гарантирует сохранение данных. Транзакция может откатиться.")}</p>}
            {uses.map(({entry,hit},i)=><Button className="lib-row" key={i} onClick={()=>open(entry.item.id,entry.method.id,hit.via)}>
              <span><strong>{entry.item.label}</strong>
                <small>{entry.item.grpc ? "gRPC" : kinds[entry.item.type]} · {entry.method.label}{entry.item.app && " · "+entry.item.app}</small>
                <small>{[catalog.nodes.get(hit.owner)?.label,hit.action.operation,"L"+hit.action.site.startLine].filter(Boolean).join(" · ")}</small>
                {(entry.conditional || hit.branch || hit.conditional) && <small className="entry-condition">
                  {[entry.conditional && msg("Подключается по условию"),hit.branch==="callback" && msg("Внутри callback"),
                    hit.branch==="catch" && msg("При ошибке"),hit.conditional && msg("По условию")].filter(Boolean).join(" · ")}
                </small>}
              </span><Icon name="play"/>
            </Button>)}
          </div>}
        </div>;
      })}
    </> : <p>{msg("От известных точек входа не удалось проследить операции с данными, отправку сообщений или вызовы API.")}</p>}
    <h3>{msg("Связанные тесты")} · {tests.length}</h3>
    <p>{msg("Упоминания модуля, его классов и методов в тестах. Покрытие и результат запуска неизвестны.")}</p>
    {tests.map(({test,matches})=><Button key={test.id} className="lib-row" onClick={()=>visit(test)}>
      <span><strong>{test.file ?? test.label}</strong><small>{[...matches].join(", ")}</small></span><Icon name="right"/>
    </Button>)}
  </div>;
}
