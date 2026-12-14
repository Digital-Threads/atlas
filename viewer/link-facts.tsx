import type { CatalogIndex, Item } from "../src/core/impact";
import type { WorkspaceLink } from "../src/core/types";
import { Button } from "./ui";
import { Icon } from "./icon";
import { reasons, statuses } from "./labels";

export function LinkFacts({detail,catalog,visit,choose}: {
  detail:WorkspaceLink; catalog:CatalogIndex; visit:(item:Item,line?:number)=>void; choose:(route:string,step:number)=>void;
}) {
  const owners = catalog.owners?.[detail.id] ?? [];
  const jump = (id?: string) => {
    const item = id && catalog.nodes.get(id);
    if (item) visit(item, id === detail.caller ? detail.site.startLine : id === detail.handler ? detail.server?.startLine : undefined);
  };
  return (
    <div className="lib-facts">
      <strong>{detail.operation}</strong><span className={"lib-type " + (detail.status === "linked" ? "" : "medium")}>{statuses[detail.status]}</span>
      {detail.observations ? <p className="lib-observed"><Icon name="check" size={15}/>Наблюдений связи · {detail.observations}</p>
        : detail.status==="linked" && !detail.channel && !detail.outbox && <p>По коду и настройкам · без наблюдений</p>}
      {detail.endpoint && <p>Схема GraphQL · <code>{detail.client}{detail.endpoint}</code></p>}
      {detail.rewrite && <p>После замены префикса {detail.rewrite.from} → {detail.rewrite.to} путь на сервере <code>{detail.rewrite.path}</code></p>}
      {detail.outbox && <p>Запись в <code>{detail.outbox.store}</code> · {detail.outbox.transport.toUpperCase()} · {detail.outbox.cluster}.
        {detail.status==="linked" && " Передача указана в настройках. Отправка и доставка не проверены."}</p>}
      {detail.channel && <>
        <p>Кластер {detail.channel.cluster} · Группа {detail.channel.group} · Реплик {detail.channel.replicas ?? "?"}</p>
        {detail.protocol === "bull" ? <p>Очередь {detail.client}. Выполнение задания не проверено.</p>
          : <p>Подписка {detail.channel.pattern}. Доставка не проверена.</p>}
        <Button variant="link" onClick={() => jump(detail.channel?.id)}>{detail.protocol==="bull"?"Показать очередь":"Показать тему и подписчиков"}</Button>
      </>}
      {detail.reason && <p>{reasons[detail.reason]}</p>}
      {!!detail.candidates?.length && <div className="lib-candidates" role="group" aria-label="Возможные обработчики">
        {detail.candidates.map(id=>{
          const candidate=catalog.nodes.get(id);
          return candidate && <Button key={id} variant="outline" aria-label={"Кандидат · "+candidate.label}
            onClick={()=>visit(candidate,candidate.line)}>
            <Icon name="file"/><span>{candidate.label}<small>{candidate.file} · L{candidate.line ?? "?"}</small></span>
            <Icon name="right"/>
          </Button>;
        })}
      </div>}
      <Button variant="link" onClick={() => jump(detail.caller)}><Icon name="file"/>{detail.site.file} · L{detail.site.startLine}</Button>
      {detail.contract && <Button variant="link" onClick={() => jump(detail.contract?.id)}><Icon name="file"/>
        {detail.contract.file} · L{detail.contract.startLine}{detail.contract.comparison!=="client_only" && detail.contract.version && " · v" + detail.contract.version}</Button>}
      <ContractVersion contract={detail.contract}/>
      {detail.server && <Button variant="link" onClick={() => jump(detail.handler)}><Icon name="file"/>{detail.server.file} · L{detail.server.startLine}</Button>}
      {owners.slice(0,4).map(o => <Button key={o.id} variant="primary" onClick={() => choose(o.id, o.step)}>
        <Icon name="play"/> Открыть путь · {o.label}</Button>)}
    </div>
  );
}

export function ContractVersion({contract}:{contract:WorkspaceLink["contract"]}) {
  if (!contract) return null;
  const {installed,version,packageVersion,client,comparison}=contract;
  const rows=[["Lock-файл",installed],["Установлено",packageVersion],["Исходники",version]];
  return <div className="contract-versions">
    {rows.map(([label,value])=><div key={label}><span>{label}</span><code>{value ?? "нет данных"}</code></div>)}
    {comparison==="identical" && <strong><Icon name="check" size={15}/>Сигнатуры RPC совпадают</strong>}
    {comparison==="client_only" && <strong>Операция есть только у клиента</strong>}
    {client && comparison!=="client_only" && <small>{client.file} · L{client.startLine}</small>}
  </div>;
}
