import { msg } from "./i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FlowStep } from "../src/core/request-flow";
import { stepName, title } from "./scene";
import { Button, Dialog, IconButton, SearchField } from "./ui";

type Props = {
  hidden:number; steps:FlowStep[]; parent?:number; selected:number; more:boolean; unloaded:string;
  choose:(i:number)=>void; close:()=>void; extend:()=>void;
};

export function StepPicker({hidden,steps,parent,selected,more,unloaded,choose,close,extend}: Props) {
  const input=useRef<HTMLInputElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const [query,setQuery]=useState("");
  const [cursor,setCursor]=useState(0);
  const [limit,setLimit]=useState(40);
  const entries=useMemo(()=>steps.flatMap((step,i)=>{
    if (parent!==undefined && step.parent!==parent) return [];
    const site=step.evidence[0];
    const caller=step.parent!==undefined ? title(steps[step.parent]) : undefined;
    const label=title(step);
    const kind=stepName(step);
    const location=site.file+" · L"+site.lines[0];
    return [{i,label,kind,caller,location,text:[label,kind,step.operation,location].join(" ").toLowerCase()}];
  }),[steps,parent]);
  const term=query.trim().toLowerCase();
  const matches=/^#?\d+$/.test(term) ? entries.filter(e=>e.i+1===Number(term.replace("#",""))) :
    entries.filter(e=>e.text.includes(term));
  const result=matches[cursor];
  useEffect(()=>{
    list.current?.querySelector(".hit")?.scrollIntoView({block:"nearest"});
  },[cursor,term]);
  const heading=parent===undefined ? msg("Найти шаг") : (msg("Вызовы из шага")+" ")+(parent+1);
  return <Dialog title={heading} className="route-picker step-picker" close={close}>
    <div className="search-field">
      <SearchField input={input} label={heading} value={query} placeholder={msg("Номер, метод, файл")}
        change={value=>{setQuery(value);setCursor(0);setLimit(40);list.current?.scrollTo(0,0);}}
        onKeyDown={e=>{
          if (e.nativeEvent.isComposing || !matches.length) return;
          if (e.key==="Enter" && result) {e.preventDefault();choose(result.i);}
          if (e.key==="ArrowUp" || e.key==="ArrowDown") {
            e.preventDefault();
            const next=(cursor+(e.key==="ArrowDown"?1:-1)+matches.length)%matches.length;
            setCursor(next);
            if (next>=limit) setLimit(next+40);
          }
        }}/>
      <IconButton name="close" label={msg("Закрыть поиск шагов")} onClick={close}/>
    </div>
    <div className="step-count" role="status" aria-atomic="true">
      {parent===undefined ? msg("Шаги запроса") : heading} · {matches.length}{" "+msg("из")+" "}{entries.length}
      {hidden>0 && <div>{msg("Скрыто шагов в текущем режиме")} · {hidden}</div>}
      {more && <div>{msg("Ещё не загружено шагов")} · {unloaded}</div>}
      {result && <span className="sr-only">{msg(". Шаг")+" "}{result.i+1}. {result.label}. {result.location}</span>}
    </div>
    <div className="results" ref={list}>
      {matches.slice(0,limit).map((hit,pos)=><Button key={hit.i} onClick={()=>choose(hit.i)}
        className={pos===cursor?"hit":""} aria-current={hit.i===selected?"step":undefined}>
        <b>{hit.i+1}</b>
        <span><strong>{hit.label}</strong><small>{hit.kind}{hit.caller && parent===undefined && (" "+msg("· из")+" ")+hit.caller}</small>
          <small>{hit.location}</small></span>
      </Button>)}
      {!matches.length && <p>{msg("Совпадений нет. Проверьте номер шага или название.")}</p>}
      {matches.length>limit && <Button variant="link" onClick={()=>setLimit(limit+40)}>{msg("Ещё результаты")}</Button>}
      {more && <Button variant="outline" onClick={extend}>{msg("Загрузить ещё шаги")}</Button>}
    </div>
  </Dialog>;
}
