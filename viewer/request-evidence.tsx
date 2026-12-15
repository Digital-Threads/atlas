import {useRef,useState} from "react";
import {alternativeEffectPaths} from "../src/core/request-effects";
import {requestTransactions} from "../src/core/transactions";
import type {FlowStep,RequestIndex} from "../src/core/request-flow";
import {Button} from "./ui";
import {Icon} from "./icon";
import {msg} from "./i18n";

export function TransactionEvidence({index,steps,open,effect}:{
  index:RequestIndex;steps:FlowStep[];open:(owner:string,line:number)=>void;effect?:boolean;
}) {
  const facts=requestTransactions(index,steps);
  if(!facts.length) return null;
  return <details className="transaction-evidence" open={effect}>
    <summary>{msg("Границы транзакции в коде")} · {facts.length}</summary>
    {facts.map(({owner,scope,wrapper,boundary})=>{
      const step=steps.find(s=>s.actionIndex!==undefined && s.evidence[0].owner===owner &&
        s.evidence[0].lines[0]>=scope.line && index.methods[owner].actions[s.actionIndex].site.offset>=scope.from &&
        index.methods[owner].actions[s.actionIndex].site.offset<scope.to);
      const guard=step?.guards?.find(g=>g.kind==="continue");
      const point=(id:string,line:number,title:string)=><Button variant="link" onClick={()=>open(id,line)}
        title={index.methods[id]?.file+" · L"+line}><Icon name="file" size={14}/>{title} · L{line}</Button>;
      return <div key={owner+":"+scope.offset}>
        {point(owner,scope.line,scope.name)}
        {guard && point(owner,guard.line,msg("Условие продолжения"))}
        {scope.exits.filter(e=>e.kind==="return" || e.kind==="throw").map((e,i)=>
          <div key={i}>{point(owner,e.line,e.kind==="throw" ? msg("Исключение") :
            step && e.line<step.evidence[0].lines[0] ? msg("Выход до вызова") : msg("Возврат"))}</div>)}
        {wrapper && boundary && point(wrapper,boundary.line,wrapper.split("method:").at(-1)!)}
        {(boundary ?? scope).exits.filter(e=>e.kind==="commit" || e.kind==="rollback").map((e,i)=>
          <div key={i}>{point(wrapper ?? owner,e.line,(e.kind==="commit" ? msg("Фиксация") : msg("Откат"))+
            " · "+e.kind+(e.caught ? " · catch" : ""))}</div>)}
        {scope.kind==="callback" && !boundary && <p>{msg("Явные вызовы commit и rollback для этой функции не установлены.")}</p>}
      </div>;
    })}
    <p>{msg("Это возможные действия в коде. Участие конкретной записи в транзакции и её результат зависят от выполнения.")}</p>
  </details>;
}

export function OtherPaths({index,handler,via,follow}:{
  index:RequestIndex;handler:string;via:number[];follow:(path:number[],effect?:boolean)=>void;
}) {
  const iterator=useRef<ReturnType<typeof alternativeEffectPaths>|null>(null);
  const [paths,setPaths]=useState<number[][]>([]);
  const [done,setDone]=useState(false);
  const [started,setStarted]=useState(false);
  function more() {
    setStarted(true);
    const search=iterator.current ??= alternativeEffectPaths(index,handler,via);
    const batch:number[][]=[];
    while(batch.length<6) {
      const next=search.next();
      if(next.done) {setDone(true);break;}
      if(!next.value) break;
      batch.push(next.value);
    }
    setPaths(old=>[...old,...batch]);
  }
  function label(path:number[]) {
    let id=handler;
    return path.map(position=>{
      const a=index.methods[id].actions[position];
      id=a.target;
      return a.label+" · L"+a.site.startLine;
    }).join(" → ");
  }
  return <div className="other-paths">
    {started && <p>{msg("Текущий путь")} · {label(via)}</p>}
    {paths.map(path=><Button key={path.join(".")} className="summary-step" onClick={()=>follow(path,true)}>
      <span>{label(path)}</span><Icon name="right"/>
    </Button>)}
    {done ? <p role="status">{paths.length ? msg("Показаны все найденные пути без повторного входа в метод.") :
      msg("Других путей от этого обработчика к той же строке не найдено.")}</p> :
      <Button variant="outline" onClick={more}>{started ? msg("Искать ещё пути") : msg("Сравнить пути к этой строке")}</Button>}
  </div>;
}
