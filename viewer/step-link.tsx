import {useState} from "react";
import {Button} from "./ui";
import {msg} from "./i18n";

const keys=["route","step","handler","edge","via","effect","axis","view","zoom"];
// Only accept a fragment. A pasted URL must never load a different document.
export function stepFragment(value:string) {
  if(!value.startsWith("#route=") || value.length>16384)return;
  const params=new URLSearchParams(value.slice(1));
  if(!params.get("route") || !params.get("snapshot") || !/^\d+$/.test(params.get("step") ?? ""))return;
  for(const key of params.keys())if(key!=="snapshot" && !keys.includes(key))return;
  return "#"+params.toString();
}

export function StepLink({snapshot}:{snapshot:string}) {
  const [copied,result]=useState(false);
  const [portable,setPortable]=useState(false);
  const url=new URL(location.href);
  url.search="";
  const query=new URLSearchParams(url.hash.slice(1));
  const locationOnly=new URLSearchParams();
  for(const key of keys)
    if(query.has(key)) locationOnly.set(key,query.get(key)!);
  locationOnly.set("snapshot",snapshot);
  url.hash=locationOnly.toString();
  return <details className="step-link">
    <summary>{msg("Ссылка на этот шаг")}</summary>
    <p>{msg("Ссылка открывает шаг в том же снимке. Для локального файла нужен доступ к той же папке. Проверьте путь и названия перед отправкой.")}</p>
    <Button variant="link" className="portable-toggle" aria-pressed={portable} onClick={()=>{setPortable(!portable);result(false);}}>{portable ? msg("Полная ссылка") : msg("Без пути к папке")}</Button>
    {portable && <p>{msg("Вставьте код в поиск Atlas в копии того же отчёта. В него входят названия из проекта и номер шага.")}</p>}
    <input readOnly aria-label={msg("Адрес шага")} onFocus={e=>e.target.select()} value={portable ? url.hash : url.href}/>
    <Button variant="outline" onClick={async e=>{
      const field=e.currentTarget.previousElementSibling as HTMLInputElement;
      try {await navigator.clipboard.writeText(portable ? url.hash : url.href);result(true);}
      catch {field.focus();field.select();}
    }}>{copied ? msg("Скопировано") : portable ? msg("Копировать код шага") : msg("Копировать ссылку")}</Button>
  </details>;
}
