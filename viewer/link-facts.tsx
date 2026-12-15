import { msg } from "./i18n";
import type { CatalogIndex, Item } from "../src/core/impact";
import type { WorkspaceLink } from "../src/core/types";
import { useState } from "react";
import { Button, Select } from "./ui";
import { Icon } from "./icon";
import { reasons, statuses } from "./labels";

export function AddressSource({link,open}:{link:WorkspaceLink;open:(line:number)=>void}) {
  const review=link.review;
  return <>
    <SourceDetails link={link} open={open}/>
    {review && <section className="review-binding">
      <span><Icon name="search" size={16}/>{msg("Что проверить")}</span>
      <code>{link.operation} · {link.client}</code>
      <div>{msg("Кто вызывает")} · {link.caller.split("method:").at(-1)}
        <small>{review.from.length ? "from · "+review.from.join(", ") : msg("Не удалось определить приложение вызывающего метода. Проверьте его регистрацию в модуле.")}</small>
      </div>
      {review.configured.length>0 && !review.from.some(a=>review.configured.includes(a)) &&
        <div>{msg("Привязка указана для другого приложения")} · {review.configured.join(", ")}</div>}
      {review.operation && <div>GraphQL · {review.operation}</div>}
      {!link.addressPath && review.suffix!==undefined && <div>{review.suffix ?
        msg("Код добавляет")+" "+review.suffix : msg("Код использует адрес целиком.")}</div>}
      {review.dynamic ? <div>{msg("Путь строится во время выполнения. Сверьте итоговый адрес с маршрутом сервера.")}</div> :
        link.reason==="missing_binding" && <div>{msg("В atlas.workspace.yaml проверьте from и client. Укажите target для своего сервиса или external для внешнего.")}</div>}
      {link.reason==="missing_handler" && <div>{msg("Сверьте приложение, префикс и имя операции с кодом получателя.")}</div>}
      {!review.possibleEntries.length && !review.dynamic && <div>{msg("Среди распознанных точек входа нет точного совпадения по операции.")}</div>}
    </section>}
  </>;
}

function SourceDetails({link,open}:{link:WorkspaceLink;open:(line:number)=>void}) {
  if (link.serviceDeclaration || link.handlerDeclaration) {
    const client=link.serviceDeclaration;
    const server=link.handlerDeclaration;
    const shared=client && server && client.file===server.file && client.startLine===server.startLine;
    return <section className="address-source" aria-label={msg("Откуда взято имя сервиса")}>
      <span><Icon name="config" size={16}/>{msg("Откуда взято имя сервиса")}</span>
      {client && <div>{shared ? msg("Клиент и обработчик") : msg("Клиент")} · <code>{client.service}</code>
        <small>{client.file} · L{client.startLine}</small></div>}
      {server && !shared && <div>{msg("Обработчик ·")+" "}<code>{server.service}</code>
        <small>{server.file} · L{server.startLine}</small></div>}
      {!shared && <div>{msg("Из сгенерированного файла взято только имя сервиса.")}</div>}
    </section>;
  }
  const config=link.configuration;
  if (!config) return link.protocol==="http" ? <section className="address-source">
    <span><Icon name="external" size={16}/>{msg("Адрес из кода")}</span>
    <code>{link.client}</code>
    {link.status==="external" ? msg("В настройках указан внешний сервис. Здесь цепочка заканчивается.") :
      !link.destination && msg("Домен известен. По одному имени нельзя определить проект-получатель.")}
  </section> : null;
  const {key,definition,variable,startLine}=config;
  const path=config.file+" · L"+startLine;
  return <section className="address-source" aria-label={msg("Откуда взят адрес")}>
    <span><Icon name="config" size={16}/>{msg("Откуда взят адрес")}</span>
    <div>{key.startsWith("env:") ? msg("Переменная") : msg("Настройка")} <code>{key.slice(key.indexOf(":")+1)}</code></div>
    {config.inCaller && startLine ? <Button variant="link" onClick={()=>open(startLine)}>
      <Icon name="file" size={15}/><span>{path}</span></Button> : <small>{path}</small>}
    {definition && <div>{msg("В коде настройки указана переменная")+" "}<code>{variable}</code>
      <small>{definition.file} · L{definition.startLine}</small></div>}
    {link.addressPath && <div className="address-parts">
      <div>{msg("Путь в настройках окружения")}<code>{link.addressPath.base}</code></div>
      {link.addressPath.suffix ? <div>{msg("Код добавляет")}<code>+ {link.addressPath.suffix}</code></div> : <div>{msg("Код использует адрес целиком.")}</div>}
      {link.addressPath.suffix && <div>{msg("Итоговый путь")}<code>{link.addressPath.path}</code></div>}
      {link.reason==="missing_handler" && link.addressPath.suffix && <div className="address-warning">{msg("Сверьте добавленную часть с маршрутом сервера. Возможно, настройка уже содержит полный путь.")}</div>}
    </div>}
    {link.reason==="missing_binding" && <div>{msg("Проверьте получателя в этом окружении. В файле состава укажите клиент")+" "}<code>{key}</code>{" "+msg("и его назначение.")}</div>}
  </section>;
}

const channelFields={
  transport:msg("Транспорт"),environment:msg("Окружение"),cluster:msg("Кластер"),prefix:msg("Префикс"),pattern:msg("Подписка"),
  queue:msg("Очередь"),job:msg("Задание"),
};

export function LinkFacts({detail,catalog,visit,choose}: {
  detail:WorkspaceLink; catalog:CatalogIndex; visit:(item:Item,line?:number,via?:WorkspaceLink)=>void; choose:(route:string,step:number)=>void;
}) {
  const owners = catalog.owners?.[detail.id] ?? [];
  const mismatch=detail.channel?.mismatch;
  const candidate=detail.channel?.candidate;
  const receiver=candidate && catalog.nodes.get(candidate.id);
  const open=(item:Item,line?:number)=>visit(item,line,detail);
  const jump = (id?: string) => {
    const item = id && catalog.nodes.get(id);
    if (item) open(item, id === detail.caller ? detail.site.startLine : id === detail.handler ? detail.server?.startLine : undefined);
  };
  return (
    <div className="lib-facts">
      <strong>{detail.operation}</strong><span className={"lib-type " + (detail.status === "linked" ? "" : "medium")}>{statuses[detail.status]}</span>
      {detail.observations ? <p className="lib-observed"><Icon name="check" size={15}/>{msg("Наблюдений связи ·")+" "}{detail.observations}</p>
        : detail.status==="linked" && !detail.channel && !detail.outbox && <p>{msg("По коду и настройкам · без наблюдений")}</p>}
      {detail.endpoint && <p>{msg("Схема GraphQL ·")+" "}<code>{detail.client}{detail.endpoint}</code></p>}
      {detail.rewrite && <p>{msg("После замены префикса")+" "}{detail.rewrite.from} → {detail.rewrite.to}{" "+msg("путь на сервере")+" "}<code>{detail.rewrite.path}</code></p>}
      {detail.outbox && <p>{msg("Запись в")+" "}<code>{detail.outbox.store}</code> · {detail.outbox.transport.toUpperCase()} · {detail.outbox.cluster}.
        {detail.status==="linked" && (" "+msg("Передача указана в настройках. Отправка и доставка не проверены."))}</p>}
      {detail.channel && <>
        <p>{detail.protocol.toUpperCase()} · {detail.channel.environment}</p>
        {detail.channel.prefixVariable && <p>{msg("Обе стороны используют префикс из")+" "}<code>{detail.channel.prefixVariable}</code>{msg(". Окружение и группа заданы в файле состава. Фактическое значение не проверялось.")}</p>}
        {!!detail.channel.prefix && <p>{msg("Префикс")+" "}{detail.channel.prefix}</p>}
        <p>{msg("Кластер")+" "}{detail.channel.cluster}{" "+msg("· Группа")+" "}{detail.channel.group}{" "+msg("· Реплик")+" "}{detail.channel.replicas ?? "?"}</p>
        {mismatch && <div className="channel-mismatch">
          <b>{channelFields[mismatch.field]}{" "+msg("· расхождение")}</b>
          <div>{msg("В канале")+" "}<code>{mismatch.expected || msg("без префикса")}</code></div>
          <div>{msg("У подписчика")+" "}<code>{mismatch.actual || msg("без префикса")}</code></div>
          {receiver && candidate && <Button variant="link" onClick={()=>open(receiver,candidate.site.startLine)}>
            <Icon name="file"/>{msg("Проверить")+" "}{receiver.label} · L{candidate.site.startLine}</Button>}
        </div>}
        {detail.protocol === "bull" ? <p>{msg("Очередь")+" "}{detail.client}{msg(". Выполнение задания не проверено.")}</p>
          : <p>{msg("Подписка")+" "}{detail.channel.pattern}{msg(". Доставка не проверена.")}</p>}
        <Button variant="link" onClick={() => jump(detail.channel?.id)}>{detail.protocol==="bull"?msg("Показать очередь"):msg("Показать тему и подписчиков")}</Button>
      </>}
      {detail.protocol==="http" && <HttpTrace {...{detail,catalog,open}}/>}
      <AddressSource link={detail} open={line=>{
        const caller=catalog.nodes.get(detail.caller);
        if (caller) open(caller,line);
      }}/>
      {detail.reason && !(detail.configuration && detail.reason==="missing_binding") && <p>{reasons[detail.reason]}</p>}
      {!!detail.review?.possibleEntries.length && !detail.candidates?.length && <details className="lib-candidates">
        <summary>{msg("Совпадает операция, получатель не подтверждён")} · {detail.review.possibleEntries.length}</summary>
        {detail.review.possibleEntries.map(id=>{
          const candidate=catalog.nodes.get(id);
          return candidate && <Button key={id} variant="outline" onClick={()=>open(candidate,candidate.line)}>
            <Icon name="file"/><span>{candidate.project} · {candidate.label}<small>{candidate.file} · L{candidate.line ?? "?"}</small></span>
          </Button>;
        })}
      </details>}
      {!!detail.candidates?.length && <div className="lib-candidates" role="group" aria-label={msg("Возможные обработчики")}>
        {detail.candidates.map(id=>{
          const candidate=catalog.nodes.get(id);
          return candidate && <Button key={id} variant="outline" aria-label={(msg("Кандидат ·")+" ")+candidate.label}
            onClick={()=>open(candidate,candidate.line)}>
            <Icon name="file"/><span>{candidate.label}<small>{candidate.file} · L{candidate.line ?? "?"}</small></span>
            <Icon name="right"/>
          </Button>;
        })}
      </div>}
      {detail.protocol!=="http" && <Button variant="link" onClick={() => jump(detail.caller)}><Icon name="file"/>{detail.site.file} · L{detail.site.startLine}</Button>}
      {detail.contract && <Button variant="link" onClick={() => jump(detail.contract?.id)}><Icon name="file"/>
        {detail.contract.file} · L{detail.contract.startLine}{detail.contract.comparison!=="client_only" && detail.contract.version && " · v" + detail.contract.version}</Button>}
      <ContractVersion contract={detail.contract}/>
      {detail.server && detail.protocol!=="http" && <Button variant="link" onClick={() => jump(detail.handler)}><Icon name="file"/>{detail.server.file} · L{detail.server.startLine}</Button>}
      {!!owners.length && !detail.handler && <p>{msg("Путь ниже ведёт от входящего запроса до места отправки. Продолжение на стороне получателя неизвестно.")}</p>}
      {!!owners.length && <RouteChoices key={detail.id} {...{catalog,owners,choose}}/>}
    </div>
  );
}

function HttpTrace({detail,catalog,open}:{
  detail:WorkspaceLink; catalog:CatalogIndex; open:(item:Item,line?:number)=>void;
}) {
  const {source,caller,handler,destination,site,server,collection,transportSite}=detail;
  const method=catalog.nodes.get(caller);
  const transport=detail.transportMethod ? catalog.nodes.get(detail.transportMethod) : undefined;
  function step(title:string,at:WorkspaceLink["site"],item?:Item) {
    const where=at.file+(at.startLine ? " · L"+at.startLine : "");
    return <li><b>{title}</b>{item ?
      <Button variant="link" onClick={()=>open(item,at.startLine)}><span>{where}</span><Icon name="right" size={15}/></Button> :
      <small>{where}</small>}</li>;
  }
  const file=(at:WorkspaceLink["site"])=>destination && at.file.startsWith(destination+"/") ?
    catalog.nodes.get(destination+"::file:"+at.file.slice(destination.length+1)) : undefined;
  return <ol className="http-trace" aria-label={msg("Путь HTTP-вызова")}>
    {step((msg("Вызывает ·")+" ")+(method?.label ?? source),site,method)}
    {transportSite && step(msg("Отправляет запрос · fetch"),transportSite,transport)}
    {handler && server ? step((msg("Принимает ·")+" ")+(catalog.nodes.get(handler)?.label ?? destination),server,catalog.nodes.get(handler)) :
      collection ? <>
        {step(msg("Общий вход · Payload"),collection.route,file(collection.route))}
        {step(msg("Регистрация коллекции"),collection.registration,file(collection.registration))}
        {step((msg("Схема ·")+" ")+collection.slug,collection.schema,file(collection.schema))}
      </> : <li><b>{detail.status==="external"?msg("Внешний сервис"):destination?msg("Обработчик не подтверждён"):msg("Получатель не определён")}</b>
        <small>{destination ?? detail.client}</small></li>}
  </ol>;
}

function RouteChoices({catalog,owners,choose}: {
  catalog:CatalogIndex; owners:NonNullable<CatalogIndex["owners"]>[string]; choose:(route:string,step:number)=>void;
}) {
  const [selected,setSelected]=useState(0);
  const choices=owners.map((owner,i)=>{
    const item=catalog.nodes.get(owner.id);
    const app=item?.app ?? item?.file;
    const project=item?.project && !app?.startsWith(item.project+" / ") ? item.project : undefined;
    const context=[project,app,(msg("шаг")+" ")+(owner.step+1)].filter(Boolean).join(" · ");
    return {owner,context,key:i};
  });
  const grouped=owners.length>4 || new Set(owners.map(o=>o.label)).size<owners.length;
  const current=choices[selected] ?? choices[0];
  return <>
    {grouped && <div className="route-choices">
      <span>{msg("Варианты пути ·")+" "}{owners.length}</span>
      <Select label={msg("Вариант маршрута")} value={current.key} onChange={e=>setSelected(Number(e.target.value))}>
        {choices.map(({key,owner,context})=><option key={key} value={key}>{key+1}. {context} · {owner.label}</option>)}
      </Select>
      <small>{current.context}</small>
    </div>}
    {(grouped ? [current] : choices).map(({owner,key})=><Button key={key} variant="primary" onClick={()=>choose(owner.id,owner.step)}>
      <Icon name="play"/>{" "+msg("Открыть путь ·")+" "}{owner.label}</Button>)}
  </>;
}

export function ContractVersion({contract}:{contract:WorkspaceLink["contract"]}) {
  if (!contract) return null;
  const {installed,version,packageVersion,client,comparison}=contract;
  const rows=[[msg("Lock-файл"),installed],[msg("Установлено"),packageVersion],[msg("Исходники"),version]];
  return <div className="contract-versions">
    {rows.map(([label,value])=><div key={label}><span>{label}</span><code>{value ?? msg("нет данных")}</code></div>)}
    {comparison==="identical" && <strong><Icon name="check" size={15}/>{msg("Сигнатуры RPC совпадают")}</strong>}
    {comparison==="client_only" && <strong>{msg("Операция есть только у клиента")}</strong>}
    {client && comparison!=="client_only" && <small>{client.file} · L{client.startLine}</small>}
  </div>;
}
