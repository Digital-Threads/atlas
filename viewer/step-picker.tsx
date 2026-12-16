import { msg } from "./i18n";
import { useEffect, useMemo, useRef, useState } from "react";
import { requestEffects } from "../src/core/request-effects";
import { effectLabel } from "./effect-label";
import type { FlowStep, RequestIndex } from "../src/core/request-flow";
import { stepName, title } from "./scene";
import { Button, Dialog, IconButton, SearchField } from "./ui";

type Result = {i:number;label:string;kind:string;location:string;text:string;caller?:string;via?:number[];source?:string;excerpt?:string};
type Props = {
  index:RequestIndex; follow:(via:number[])=>void; open:(id:string,line:number)=>void;
  hidden:number; steps:FlowStep[]; parent?:number; selected:number; more:boolean; unloaded:string;
  choose:(i:number)=>void; close:()=>void; extend:()=>void;
};

export function StepPicker({index,follow,open,hidden,steps,parent,selected,more,unloaded,choose,close,extend}: Props) {
  const input=useRef<HTMLInputElement>(null);
  const list=useRef<HTMLDivElement>(null);
  const [query,setQuery]=useState("");
  const [cursor,setCursor]=useState(0);
  const [limit,setLimit]=useState(40);
  const entries=useMemo<Result[]>(()=>steps.flatMap((step,i)=>{
    if (parent!==undefined && step.parent!==parent) return [];
    const site=step.evidence[0];
    const caller=step.parent!==undefined ? title(steps[step.parent]) : undefined;
    const label=title(step);
    const kind=stepName(step);
    const location=site.file+" · L"+site.lines[0];
    return [{i,label,kind,caller,location,text:[label,kind,caller,step.operation,location].join(" ").toLowerCase()}];
  }),[steps,parent]);
  const term=query.trim().toLowerCase();
  const handler=steps[1];
  const {branches,methods}=useMemo(()=>{
    const methods=new Map<string,string>();
    if(parent!==undefined || !handler || (handler.gap && handler.gap.kind!=="preview"))return {branches:[],methods};
    methods.set(handler.target,handler.label);
    const hits=requestEffects(index,handler.target,undefined,undefined,methods).effects.filter(hit=>hit.branch);
    // Keep the same order as the summary, with possible writes first.
    const branches:Result[]=hits.sort((a,b)=>Number(b.action.kind==="write")-Number(a.action.kind==="write")).map(hit=>{
      const {kind,context,ownerPath,path}=effectLabel(index,handler,hit);
      const {action,via}=hit;
      const location=action.site.file+" · L"+action.site.startLine;
      const label=action.label;
      return {i:-1,label,via,caller:ownerPath,kind:[msg("Отдельная ветка"),kind,context,action.operation].filter(Boolean).join(" · "),
        location,text:[label,kind,context,action.operation,location,...path.slice(1)].join(" ").toLowerCase()};
    });
    return {branches,methods};
  },[handler,index,parent]);
  const numeric=/^#?\d+$/.test(term);
  const primary=numeric ? entries.filter(e=>e.i+1===Number(term.replace("#",""))) : entries.filter(e=>e.text.includes(term));
  const alternatives=numeric ? [] : branches.filter(e=>e.text.includes(term));
  const source:Result[]=[];
  if(parent===undefined && term.length>=3 && !numeric) {
    for(const [id,label] of methods) {
      const method=index.methods[id];
      if(!method?.code.toLowerCase().includes(term))continue;
      method.code.split(/\r?\n/).forEach((text,offset)=>{
        if(!text.toLowerCase().includes(term))return;
        const line=method.line+offset;
        source.push({i:line,source:id,label,kind:msg("Только совпадение в коде"),location:method.file+" · L"+line,text:"",excerpt:text.trim()});
      });
    }
  }
  const matches=primary.concat(alternatives,source);
  function pick(hit:Result) {
    if(hit.via)follow(hit.via);
    else if(hit.source)open(hit.source,hit.i);
    else choose(hit.i);
  }
  const result=matches[cursor];
  useEffect(()=>{
    list.current?.querySelector(".hit")?.scrollIntoView({block:"nearest"});
  },[cursor,term]);
  const heading=parent===undefined ? msg("Найти шаг") : (msg("Вызовы из шага")+" ")+(parent+1);
  return <Dialog title={heading} className="route-picker step-picker" close={close}>
    <div className="search-field">
      <SearchField input={input} label={heading} value={query} placeholder={parent===undefined?msg("Шаг, метод, таблица или текст в коде"):msg("Номер, метод, файл")}
        change={value=>{setQuery(value);setCursor(0);setLimit(40);list.current?.scrollTo(0,0);}}
        onKeyDown={e=>{
          if (e.nativeEvent.isComposing || !matches.length) return;
          if (e.key==="Enter" && result) {e.preventDefault();pick(result);}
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
      {term && <div><strong>{msg("Найдено совпадений")} · {matches.length}</strong></div>}
      {parent===undefined ? msg("Шаги запроса") : heading} · {primary.length}{" "+msg("из")+" "}{entries.length}
      {branches.length>0 && !numeric && <div>{msg("Действия в других ветках")} · {alternatives.length}{" "+msg("из")+" "}{branches.length}</div>}
      {!!source.length && <div>{msg("Только совпадение в коде")} · {source.length}</div>}
      {hidden>0 && <div>{msg("Скрыто шагов в текущем режиме")} · {hidden}</div>}
      {more && <div>{msg("Ещё не загружено шагов")} · {unloaded}</div>}
      {result && <span className="sr-only">{result.via || result.source ? result.kind : msg(". Шаг")+" "+(result.i+1)}. {result.label}. {result.location}</span>}
    </div>
    <div className="results" ref={list}>
      {matches.slice(0,limit).map((hit,pos)=><Button key={hit.via?.join(".")+"-"+hit.source+"-"+hit.i} onClick={()=>pick(hit)}
        className={pos===cursor?"hit":""} aria-current={!hit.source && hit.i===selected?"step":undefined}>
        <b aria-hidden={!!hit.via || !!hit.source}>{hit.via?"↳":hit.source?"‹›":hit.i+1}</b>
        <span><strong>{hit.label}</strong><small>{hit.kind}{hit.caller && parent===undefined && (" "+msg("· из")+" ")+hit.caller}</small>
          {hit.excerpt && <small><code>{hit.excerpt}</code></small>}<small>{hit.location}</small></span>
      </Button>)}
      {!matches.length && <p>{msg("Совпадений нет. Проверьте номер шага или название.")} {parent===undefined && msg("Поиск охватывает загруженные шаги и действия в отдельных ветках. От трёх символов ищем и в доступных фрагментах кода связанных методов.")}</p>}
      {matches.length>limit && <Button variant="link" onClick={()=>setLimit(limit+40)}>{msg("Ещё результаты")}</Button>}
      {more && <Button variant="outline" onClick={extend}>{msg("Загрузить ещё шаги")}</Button>}
    </div>
  </Dialog>;
}
