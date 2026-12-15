import { msg } from "./i18n";
import { useMemo } from "react";
import type { CatalogIndex, Item } from "../src/core/impact";
import { deliveryPoints, type DeliveryPoint } from "../src/core/delivery";
import type { Page } from "./catalog";
import { Button, IconButton, Select } from "./ui";
import { Icon } from "./icon";
import "./delivery.css";

type Props={item:Item;catalog:CatalogIndex;page:Page;move:(page:Page)=>void;visit:(item:Item,line?:number)=>void};
export function Delivery({item,catalog,page,move,visit}:Props) {
  const {senders,handlers,jobs}=useMemo(()=>deliveryPoints(catalog,item,page.job),[catalog,item,page.job]);
  const point=(items:DeliveryPoint[],id?:string)=>id ? items.find(p=>p.edge.id===id) : items.length===1?items[0]:undefined;
  const sender=point(senders,page.sender);
  const handler=point(handlers,page.receiver);
  const queue=item.type==="queue";
  const stages=[
    {label:msg("Отправитель"),item:sender?.item,edge:sender?.edge},
    {label:queue?msg("Очередь"):msg("Событие"),item,edge:undefined},
    {label:msg("Получатель"),item:handler?.item,edge:handler?.edge},
  ];
  const at=page.stage==="0" || page.stage==="2" ? Number(page.stage) : 1;
  const current=stages[at];
  const line=current.edge?.lines?.[0] ?? current.item?.line;
  const target=current.item;
  const select=(at:number)=>move({...page,stage:String(at)});
  const picker=(choices:DeliveryPoint[],value:string|undefined,side:"sender"|"receiver")=>
    <Select label={side==="sender"?msg("Выбрать отправителя"):msg("Выбрать получателя")} value={value ?? ""}
      onChange={e=>move({...page,[side]:e.target.value,stage:side==="sender"?"0":"2"})}>
      <option value="">{msg("Выбрать ·")+" "}{choices.length}</option>
      {choices.map(({edge,item})=><option value={edge.id} key={edge.id}>
        {[item.project,item.label,edge.detail,edge.lines?.[0] && "L"+edge.lines[0]].filter(Boolean).join(" · ")}
      </option>)}
    </Select>;
  return <section className="delivery" aria-label={msg("Путь сообщения")}>
    <h3>{msg("Путь сообщения")}<small>{msg("Получателей ·")+" "}{handlers.length}</small></h3>
    {jobs.length>0 && <Select label={msg("Имя задания")} value={page.job ?? ""}
      onChange={e=>move({...page,job:e.target.value,sender:undefined,receiver:undefined,stage:"1"})}>
      <option value="">{msg("Все задания")}</option>{jobs.map(job=><option key={job}>{job}</option>)}
    </Select>}
    <div className="delivery-lane">
      {stages.map((stage,i)=>{
        const options=i===0?senders:handlers;
        return <div key={i}>
          <Button aria-pressed={i===at} disabled={!stage.item} onClick={()=>select(i)}>
            <Icon name={i===0?"publish":i===1?"path":"handler"}/>
            <span><small>{stage.label}</small>{stage.item ? [stage.item.project,stage.item.label].filter(Boolean).join(" · ") :
              options.length ? msg("Выберите вариант") : msg("В снимке не найден")}</span>
            {stage.item && <Icon name="right"/>}
          </Button>
          {i!==1 && options.length>1 && (i===0?picker(senders,page.sender,"sender"):picker(handlers,page.receiver,"receiver"))}
        </div>;
      })}
    </div>
    <div className="delivery-step" aria-live="polite">
      <IconButton name="left" label={msg("Назад по сообщению")} disabled={!stages[at-1]?.item} onClick={()=>select(at-1)}/>
      <strong>{at+1} / 3 · {current.label}</strong>
      <IconButton name="right" label={msg("Далее по сообщению")} disabled={!stages[at+1]?.item} onClick={()=>select(at+1)}/>
    </div>
    {current.edge && target && <>
      {(current.edge.detail || current.edge.conditional || current.edge.inferred) && <small>{[current.edge.detail,current.edge.conditional && msg("Условная регистрация"),
        current.edge.inferred && msg("По конфигурации")].filter(Boolean).join(" · ")}</small>}
      <Button className="delivery-source" variant="link" onClick={()=>visit(target,line)}>
        <Icon name="file"/>{target.file ?? target.label}{line && " · L"+line}<Icon name="right"/></Button>
      {at===2 && <Button variant="link" onClick={()=>move({tab:"path",from:target.id,trace:"1"})}>
        <Icon name="path"/>{msg("Действия получателя")}</Button>}
    </>}
    <p>{msg("Статические связи. Факт доставки и порядок обработки неизвестны.")}</p>
  </section>;
}
