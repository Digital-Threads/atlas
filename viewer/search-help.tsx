import {useState} from "react";
import {Button} from "./ui";
import {msg} from "./i18n";
import type {Item} from "../src/core/impact";
import type {Move,Page} from "./catalog";

// Vocabulary is only a way to find existing labels. Never add graph edges or
// choose a service from these words. Exact matches always have priority.
const words:Record<string,string[]>={
  права:["permission","access","role"],роль:["role","permission"],проверки:["validate","check"],блокировка:["blocked","banned","blacklist"],
  возвраты:["refund","rolled_back","rollback"],откат:["rolled_back","rollback"],продавец:["seller","sell"],покупатель:["buyer","buy"],
  подтверждение:["confirmed","confirm"],прочитано:["markAsRead","read"],прочтение:["asRead","read"],отправка:["send","publish"],статус:["status","state"],
  поступление:["credit","deposit"],зачисление:["credit","balance"],списание:["debit","withdraw"],резерв:["frozen","reserve"],разморозка:["releaseFrozen"],
  refund:["rolled_back","rollback"],permissions:["role","access"],unread:["asRead","unreadMessages"],опубликован:["published","active"],
  вход:["login","auth"],авторизация:["auth","login"],регистрация:["signup","register","auth","createUser"],профиль:["profile","viewer"],
  пароль:["password"],пользователь:["user"],пользователи:["users"],телефон:["phone"],код:["otp","code"],
  покупка:["buy","purchase"],купить:["buy","purchase"],звезды:["stars"],звезд:["stars"],оплата:["payment","invoice"],
  платеж:["payment","invoice"],платежа:["payment"],оплате:["payment"],счет:["invoice"],платежи:["payments","invoice"],
  зависший:["recover","stuck"],зависшие:["stuck","recover"],депозит:["deposit"],депозиты:["deposits","deposit"],вывод:["withdraw","payout"],
  возврат:["refund","rolled_back","rollback"],отмена:["cancel"],заказ:["order"],товар:["item","product"],товары:["items","products"],
  объявление:["listing","item"],сделка:["deal"],цена:["price"],модерация:["moderation"],спор:["dispute","problem"],
  чат:["chat"],сообщение:["message"],уведомление:["notification","webhook"],уведомления:["notifications","notification"],
  письмо:["email","mail"],розыгрыш:["lottery","giveaway"],файл:["file"],файла:["file"],загрузка:["upload"],
  баннер:["banner"],баннеры:["banners"],ошибка:["error","failure"],непрочитанные:["unread"],изображение:["image"],счета:["invoices","invoice"],отменить:["cancel"],задача:["job","task"],продажа:["sale","sell"],сообщения:["messages","message"],комиссия:["fee","commission"],баланс:["balance"],
  очередь:["queue"],модуль:["module"],таблица:["table"],событие:["event"],поиск:["search"],доставка:["delivery"],
  адрес:["address"],подписка:["subscription"],проверка:["check","verification"],сервис:["service"],карта:["map"]
};
export function searchTerms(value:string,alias?:string) {
  const tokens=value.toLowerCase().replaceAll("ё","е").split(/\s+/).filter(t=>!["о","об","в","на","денег","для","по","от"].includes(t));
  const parts=tokens.map(t=>Object.hasOwn(words,t) ? words[t] : [t]);
  const suggestions=parts.some((p,i)=>p[0]!==tokens[i]) ?
    [parts.map(p=>p[0]).join(" "),...parts.slice().reverse().flat()] : [];
  return [...new Set([alias,...suggestions].filter((s):s is string=>!!s && s!==value))].slice(0,6);
}
export function SearchHelp({page,move,terms,used,alias,save,items,focus}:{
  page:Page;move:Move;terms:string[];used?:string;alias?:string;save:(value:string)=>void;items:Item[];focus:()=>void;
}) {
  const [value,setValue]=useState(alias??"");
  const firstApp=items.find(item=>item.app && item.app!=="?")?.app;
  const differentScope=items.some(item=>item.project!==items[0].project || (item.app && item.app!=="?" && item.app!==firstApp));
  return <div className="search-help">
    {/^(карта|map)$/i.test(page.query?.trim()??"") && <Button variant="outline" onClick={()=>move({tab:"map",project:page.project})}>{msg("Открыть карту")}</Button>}
    {used && <div role="status">{msg("Близкие совпадения по запросу")} <strong>{used}</strong></div>}
    {differentScope && items[0]?.label!==items[1]?.label && <div>{msg("Проверьте проект и приложение у результата.")}</div>}
    {!!terms.length && <div>{terms.filter(term=>term!==used).map(term=><Button variant="outline" key={term}
      onClick={()=>{move({tab:"all",query:term,project:page.project});focus();}}>{term}</Button>)}</div>}
    {!items.length && <div>
      <Button variant="outline" onClick={()=>move({tab:"modules",project:page.project})}>{msg("Открыть модули")}</Button>
      <Button variant="outline" onClick={()=>move({tab:"flows",project:page.project})}>{msg("Открыть API и события")}</Button>
      <Button variant="outline" onClick={()=>move({tab:"home",project:page.project})}>{msg("Вернуться к обзору")}</Button>
    </div>}
    <details><summary>{msg("Свой термин для поиска")}</summary>
      <p>{msg("Как искать это выражение в коде? Название сохранится в этом браузере для данного отчёта.")}</p>
      <form onSubmit={e=>{e.preventDefault();save(value.trim());focus();}}>
        <input aria-label={msg("Название в коде")} maxLength={100} value={value}
          placeholder={msg("Имя модуля или операции")} onChange={e=>setValue(e.target.value)}/>
        <Button type="submit" variant="outline" disabled={!value.trim() || value===alias}>{msg("Сохранить")}</Button>
        {alias && <Button variant="link" onClick={()=>{setValue("");save("");focus();}}>{msg("Удалить")}</Button>}
      </form>
    </details>
  </div>;
}
