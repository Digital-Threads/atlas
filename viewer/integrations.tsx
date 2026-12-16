import type {RequestIndex} from "../src/core/request-flow";
import {Button} from "./ui";
import {Icon} from "./icon";
import {msg} from "./i18n";

export function Integrations({index,methods,open,inspect}:{
  index:RequestIndex;methods:Map<string,string>;open:(id:string,line:number)=>void;inspect:(id:string)=>void;
}) {
  const calls=[...methods].flatMap(([owner,name])=>
    index.methods[owner]?.integrations?.map(site=>({site,owner,name}))??[]);
  if(!calls.length)return null;
  return <details className="integration-sites">
    <summary>{msg("Клиенты SDK и контракты сообщений")} · {calls.length}</summary>
    {calls.some(c=>c.site.kind==="client") && <p>{msg("Показаны вызовы клиента из библиотеки. Сам по себе вызов метода не доказывает отправку запроса в сеть.")}</p>}
    {calls.some(c=>c.site.kind!=="client") && <p>{msg("Сверьте версии пакета, настройки очереди и регистрацию обработчика. Совпадение импорта не подтверждает доставку сообщения.")}</p>}
    {calls.map(({site,owner,name},i)=>{
      const matches=site.kind==="send" ? (index.background??[]).flatMap(entry=>{
        if(entry.trigger?.type!=="contract")return [];
        const handler=entry.handlers[0];
        const ref=index.methods[handler.target]?.integrations?.find(r=>r.kind==="receive" && r.module===site.module && r.symbol===site.symbol);
        return ref?[{entry,handler,ref}]:[];
      }):[];
      return <div key={i}>
        <Button className="summary-step" onClick={()=>open(owner,site.line)}>
          <Icon name="call"/><span>
            <small>{site.kind==="client"?msg("Метод клиента"):site.kind==="send"?msg("Отправка по контракту"):msg("Подписка по контракту")}</small>
            {site.symbol}{site.kind==="client" && "."+site.operation}
            <small>{[site.module,site.version].filter(Boolean).join(" · ")}</small>
            <small>{name} · L{site.line}{site.kind==="client" && " · "+msg("Создание клиента")+" · L"+site.created}</small>
          </span><Icon name="right"/>
        </Button>
        {matches.map(({entry,handler,ref})=><Button className="summary-step contract-receiver" key={entry.id} onClick={()=>inspect(entry.id)}>
          <Icon name="server"/><span>
            <small>{msg("Возможный получатель")} · {entry.project??index.project}</small>
            {handler.label}
            <small>{msg("Версии в package.json")} · {site.version??"?"} → {ref.version??"?"}</small>
          </span><Icon name="right"/>
        </Button>)}
        {site.kind==="send" && !matches.length && <p>{msg("В снимке нет обработчика с тем же импортом контракта. Проверьте проект получателя и его ветку.")}</p>}
      </div>;
    })}
  </details>;
}
