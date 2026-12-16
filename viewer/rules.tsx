import { useMemo, useRef, useState } from "react";
import type { RequestIndex } from "../src/core/request-flow";
import type { CodeRule } from "../src/core/types";
import { msg } from "./i18n";
import { Button, SearchField } from "./ui";
import { searchTerms } from "./search-help";
import "./rules.css";

const groups={branch:msg("Условия"),access:msg("Права и роли"),state:msg("Статусы и флаги"),action:msg("Действия по условиям")};
type Group=keyof typeof groups;
type Open=(owner:string,line:number)=>void;
function evidence(index:RequestIndex,methods:Map<string,string>) {
  return [...methods].flatMap(([owner,name])=>{
    const method=index.methods[owner];
    if(!method?.code)return [];
    const lines=method.code.split(/\r?\n/);
    const excerpt=(span?:CodeRule["line"])=>{
      if(!span || span[0]<method.line || span[0]>=method.line+lines.length)return "";
      const start=span[0]-method.line;
      const text=lines.slice(start,Math.min(start+4,span[1]-method.line+1)).map(s=>s.trim()).join(" ");
      return text.length>190 || span[1]-span[0]>=4 ? text.slice(0,190)+"…" : text;
    };
    const rules=method.rules??[];
    const conditions=new Map(rules.filter(r=>r.kind==="branch").map(r=>[r.guardLine??r.line[0],r]));
    const actions=method.actions.flatMap(action=>{
      const guards=(action.site.guards??[]).flatMap(g=>{
        if(g.kind!=="then" && g.kind!=="else" && g.kind!=="continue")return [];
        const span=conditions.get(g.line)?.line??[g.line,g.line] as [number,number];
        const text=excerpt(span);
        if(!text)return [];
        const title=g.kind==="then"?msg("Если да"):g.kind==="else"?msg("Если нет"):msg("После проверки");
        return [{title,text,line:span[0],early:g.kind==="continue"}];
      });
      if(!guards.length)return [];
      const line:[number,number]=[action.site.startLine,action.site.endLine];
      const text=excerpt(line);
      if(!text)return [];
      return [{owner,name,rule:{kind:"action" as const,line},text,yes:"",no:"",guards,label:action.label}];
    });
    const statements=rules.flatMap(rule=>{
      const text=excerpt(rule.line);
      if(!text || text==="...")return [];
      const yes=excerpt(rule.yes),no=excerpt(rule.no);
      return [{owner,name,rule,text,yes,no,guards:[],label:""}];
    });
    return [...statements,...actions];
  });
}
export function Rules({index,methods,open}:{index:RequestIndex;methods:Map<string,string>;open:Open}) {
  const rows=useMemo(()=>evidence(index,methods),[index,methods]);
  const input=useRef<HTMLInputElement>(null);
  const [picked,pick]=useState<Group>();
  const [query,filter]=useState("");
  const [limit,show]=useState(12);
  const kinds=(Object.keys(groups) as Group[]).filter(kind=>rows.some(row=>row.rule.kind===kind));
  if(!kinds.length)return null;
  const group=picked && kinds.includes(picked)?picked:kinds[0];
  const terms=[query,...searchTerms(query)].map(t=>t.toLowerCase().replaceAll("_",""));
  const matches=rows.filter(row=>!query || terms.some(term=>[row.text,row.yes,row.no,row.name,row.label,...row.guards.map(g=>g.text)].join(" ").toLowerCase().replaceAll("_","").includes(term)));
  const visible=matches.filter(r=>!picked && query || r.rule.kind===group);
  return <details className="code-rules">
    <summary>{msg("Условия, права и статусы")}</summary>
    <p>{msg("Собраны строки из обработчика и вызываемых функций. Роли и статусы найдены по именам в коде. Проверьте контекст перед выводом о доступе.")}</p>
    <SearchField input={input} label={msg("Поиск по условиям")} placeholder={msg("Статус, роль или метод")} value={query} change={s=>{filter(s);show(12);pick(undefined);}}/>
    <div className="rules-filters">
      {query && <Button variant="outline" aria-pressed={!picked} onClick={()=>{pick(undefined);show(12);}}>{msg("Все")} · {matches.length}</Button>}
      {kinds.map(k=><Button variant="outline" key={k} aria-pressed={(!query || !!picked) && k===group} onClick={()=>{pick(k);show(12);}}>
        {groups[k]} · {matches.filter(row=>row.rule.kind===k).length}
      </Button>)}
    </div>
    {group==="action" && <p>{msg("Для каждого вызова показаны условия его ветки. Предыдущие проверки могли остановить выполнение раньше.")}</p>}
    {!visible.length && <p role="status">{msg("Нет совпадений")}</p>}
    {visible.slice(0,limit).map(({owner,name,rule,text,yes,no,guards,label},i)=>{
      const part=(title:string,value:string,line:number)=><Button onClick={()=>open(owner,line)} title={index.methods[owner].file+" · L"+line}>
        <small>{title} · L{line}</small><code>{value}</code></Button>;
      const prior=guards.filter(g=>g.early);
      const current=guards.filter(g=>!g.early);
      const checks=(items:typeof guards)=>items.map(({title,text,line},j)=><div className="rule-guard" key={j}>{part(title,text,line)}</div>);
      return <div key={owner+":"+rule.line[0]+":"+i} className="rule-evidence">
        <strong>{name}{label && " → "+label}</strong>
        {prior.length>1 && current.length>0 ? <details className="prior-checks"><summary>{msg("Предыдущие проверки")} · {prior.length}</summary>
          {checks(prior)}</details> : checks(prior)}
        {checks(current)}
        {part(label?msg("Вызов"):groups[rule.kind],text,rule.line[0])}
        {rule.kind!=="action" && yes && rule.yes && rule.yes[0]!==rule.line[0] && part(msg("Если да · начало ветки"),yes,rule.yes[0])}
        {rule.kind!=="action" && no && rule.no && rule.no[0]!==rule.line[0] && part(msg("Иначе · начало ветки"),no,rule.no[0])}
      </div>;
    })}
    {visible.length>limit && <Button variant="link" onClick={()=>show(limit+12)}>{msg("Ещё результаты")}</Button>}
  </details>;
}
