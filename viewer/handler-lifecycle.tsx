import type { HandlerFact } from "../src/core/types";
import { msg } from "./i18n";
import { Icon } from "./icon";
import { Button } from "./ui";

const scope={
  module:msg("Модуль"), application:msg("Приложение"), controller:msg("Контроллер"), handler:msg("Метод"), parameter:msg("Параметр"),
};
const label={
  middleware:"Middleware", guard:msg("Доступ"), pipe:msg("Обработка данных"), interceptor:msg("Перехватчик"), filter:msg("Фильтр ошибок"),
  status:msg("Статус HTTP"), response:msg("Объект ответа"), return:msg("Возврат"), throw:msg("Исключение"),
};

function Fact({fact,open}:{fact:HandlerFact;open?:(line:number)=>void}) {
  const {kind,name,line,file,conditional}=fact;
  const source=file+" · L"+line;
  return <div className="handler-fact">
    <div>
      <small>{label[kind]} · {scope[fact.scope]}{conditional && " · "+msg("По условию")}</small>
      <strong>{name ?? (kind==="return" ? "return" : kind==="throw" ? "throw" :
        kind==="response" ? "@Res" : msg("Не определено"))}</strong>
      {!open && <small>{source}</small>}
    </div>
    {open && (
      <Button variant="link" title={source} onClick={()=>open(line)}><Icon name="file" size={14}/>L{line}</Button>)}
  </div>;
}

export function Lifecycle({facts,open,inspect,background}:{background?:boolean;facts:HandlerFact[];open?:(line:number)=>void;inspect?:(id:string,line:number)=>void}) {
  const outcomes=facts.filter(f=>["return","status","response","throw"].includes(f.kind));
  if (open) return outcomes.length>0 && <div className="handler-exits">
    <h3>{msg("Как завершается метод")}</h3>
    {outcomes.map((fact,i)=>{
      const reply=fact.scope==="handler" && fact.name?.includes("(") && ["response","status"].includes(fact.kind);
      return <Fact key={i} fact={fact} open={fact.kind==="return" || fact.kind==="throw" || reply ? open : undefined}/>;
    })}
    <p>{background ? msg("Завершение метода не подтверждает доставку или повтор сообщения.") :
      msg("Фильтры и перехватчики могут изменить ответ клиенту.")}</p>
  </div>;
  const global=facts.filter(f=>f.scope==="application");
  const local=facts.filter(f=>f.scope!=="application" && !outcomes.includes(f));
  return <>
    {global.length>0 && <details className="handler-global">
      <summary>{msg("Настройки приложения")} · {global.length}</summary>
      <p>{msg("Объявлены для приложения. Порядок и выполнение зависят от запуска.")}</p>
      {global.map((fact,i)=><Fact key={i} fact={fact}/>)}
    </details>}
    {local.length>0 && <div className="handler-checks">
      {local.map((fact,i)=><Fact key={i} fact={fact}
        open={fact.sourceMethod && inspect ? line=>inspect(fact.sourceMethod!,line) : undefined}/>)}
    </div>}
  </>;
}
