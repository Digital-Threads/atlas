import { useMemo } from "react";
import { requestEffects } from "../src/core/request-effects";
import { TransactionEvidence, OtherPaths } from "./request-evidence";
import { Lifecycle } from "./handler-lifecycle";
import type { FlowStep, RequestIndex } from "../src/core/request-flow";
import { msg } from "./i18n";
import { stepName } from "./scene";
import { Icon } from "./icon";
import { Button } from "./ui";

// Keep effects tied to their own step. A traversal can have multiple leaves,
// and reaching the last item in the list says nothing about an HTTP response.
export function RequestSummary({steps,index,select,open,more,unloaded,extend,via,follow,effect,main,trigger}:{
  via?:number[]; effect?:boolean; follow:(via:number[],effect?:boolean)=>void; main:()=>void;
  trigger?:RequestIndex["routes"][number]["trigger"];
  steps:FlowStep[]; index:RequestIndex; select:(step:number)=>void;
  open:(owner:string,line:number)=>void; more:boolean; unloaded:string; extend:()=>void;
}) {
  const handler=steps[1];
  const deferred=useMemo(()=>!via && handler && (!handler.gap || handler.gap.kind==="preview") ?
    requestEffects(index,handler.target).effects.filter(hit=>hit.branch) : [],[handler,via,index]);
  if (!handler) return null;
  const contract=handler.contract;
  const direct:number[]=[], effects:number[]=[], gaps:number[]=[], external:number[]=[];
  const visited=new Set<string>();
  const branches:{parent:number;actionIndex:number;owner:string;label:string;line:number;failure:boolean}[]=[];
  steps.forEach((step,i)=>{
    if (step.parent===1) direct.push(i);
    if (step.remote || ["write","read","external","publish"].includes(step.kind)) effects.push(i);
    if (step.gap?.kind==="external") external.push(i);
    else if ((step.gap && step.gap.kind!=="preview") || step.cycle ||
      (step.remote && !["external","linked"].includes(step.remote.status))) gaps.push(i);
    if (effect || (via && i<=via.length)) return;
    if (visited.has(step.target) || !["handler","call"].includes(step.kind) || step.cycle ||
      (step.gap && step.gap.kind!=="preview")) return;
    visited.add(step.target);
    for (const [actionIndex,action] of (index.methods[step.target]?.actions ?? []).entries()) {
      const failure=action.site.context.includes("catch");
      if (failure || action.site.context.includes("callback")) {
        branches.push({parent:i,actionIndex,owner:step.target,line:action.site.startLine,failure,label:action.label});
      }
    }
  });
  const grouped=new Map<string,number[]>();
  for(const i of effects) {
    const s=steps[i];
    const key=JSON.stringify([s.kind,s.target,s.remote?.operation,s.operation]);
    const list=grouped.get(key) ?? [];
    list.push(i);
    grouped.set(key,list);
  }
  const writes=deferred.filter(hit=>hit.action.kind==="write");
  const other=deferred.filter(hit=>hit.action.kind!=="write");
  function destination(hit:typeof deferred[number]) {
    const {action,branch,via}=hit;
    return <Button key={via.join(".")} className="summary-step" onClick={()=>follow(via,true)}>
      <Icon name={action.kind==="write" ? "write" : "right"}/><span>
        <small>{branch==="catch" ? msg("При ошибке") : msg("Внутри callback")} · {action.operation ?? action.site.file} · L{action.site.startLine}</small>
        {action.label}</span><Icon name="right"/>
    </Button>;
  }
  function explore(parent:number,action:number) {
    const path=[action];
    for (let i=parent; i>1; i=steps[i].parent!) path.push(steps[i].actionIndex!);
    follow(path.reverse());
  }
  const effectIds=new Set(effects);
  function jump(i:number) {
    const step=steps[i];
    return <Button key={i} className="summary-step" onClick={()=>select(i)}>
      <b>{i+1}</b><span><small>{stepName(step)}{step.inferred && " ≈"}</small>{step.label}
        {!effect && effectIds.has(i) && <small>{steps[step.parent!].label} · L{step.evidence[0].lines[0]}</small>}
        {effect && i===steps.length-1 && <small>{[step.operation,step.evidence[0].file,"L"+step.evidence[0].lines[0]].filter(Boolean).join(" · ")}</small>}
      </span><Icon name="right" size={15}/>
    </Button>;
  }
  return <section className="request-summary" aria-label={msg("От обработчика до результата")}>

    {trigger && <p>{trigger.type==="grpc" ? "gRPC" : trigger.type==="scheduled_job" ? msg("По расписанию") : msg("При получении сообщения")}
      {trigger.schedule && " · "+trigger.schedule}
      {trigger.disabled ? " · "+msg("Отключено в коде") : (trigger.uncertain || handler.conditionalRegistration) && " · "+msg("Подключается по условию")}</p>}
    {effect ? <>
      {jump(steps.length-1)}
      <p>{msg("Показан один возможный путь до выбранного действия. Другие вызовы скрыты.")}</p>
      {steps.at(-1)?.kind==="write" && <p>{msg("Вызов записи в коде не гарантирует сохранение данных. Транзакция может откатиться.")}</p>}
      <Button variant="link" onClick={main}>{msg("Открыть основной путь")}</Button>
    </> : via && <p>{msg("Ветвь может не выполниться. Тип результата относится к исходному запросу.")}</p>}
    {effect && via && <OtherPaths index={index} handler={handler.target} via={via} follow={follow}/>}
    {jump(1)}
    <TransactionEvidence {...{index,steps,open,effect}}/>
    {effect && steps.map((step,i)=>i!==steps.length-1 && (step.branch || step.guards?.some(g=>g.kind!=="join" && g.kind!=="try")) ?
      <div className="summary-branch" key={step.id}>{jump(i)}
        <Button variant="link" onClick={()=>open(step.evidence[0].owner,step.guards?.find(g=>g.kind!=="join" && g.kind!=="try")?.line ?? step.evidence[0].lines[0])}>
          <Icon name="file" size={14}/>{msg("Код")}
        </Button>
      </div> : null)}
    {!effect && contract?.lifecycle && <Lifecycle facts={contract.lifecycle} inspect={open}/>}
    {contract?.inputs.length ? <p>{msg("Тип входных данных")} · <strong>{contract.inputs.join(", ")}</strong></p> : null}
    {!contract?.lifecycle && contract?.checks.length ? <p>{msg("Декораторы метода")} · {contract.checks.join(", ")}</p> : null}
    {!!writes.length && <details open={writes.length<=3} className="summary-writes">
      <summary>{msg("Возможные записи в отдельных ветках")} · {writes.length}</summary>
      <p>{msg("Показан один пример пути к каждому месту вызова в ветке.")}</p>
      {writes.map(destination)}
    </details>}
    {!!other.length && <details>
      <summary>{msg("Чтения и отправка данных в отдельных ветках")} · {other.length}</summary>
      {other.map(destination)}
    </details>}
    {via ? !effect && jump(via.length+1) : direct.length>0 && <details open={direct.length<=2}>
      <summary>{msg("Первые вызовы")} · {direct.length}</summary>{direct.map(jump)}
    </details>}
    {effect ? null : effects.length>0 ? <details open={effects.length<=4}>
      <summary>{msg("Возможные действия")} · {effects.length}</summary>
      <p>{msg("По коду. Набор действий зависит от условий выполнения.")}</p>
      {[...grouped.values()].map(list=>list.length===1 ? jump(list[0]) :
        <details className="repeated-effect" key={"group"+list[0]}>
          <summary>{stepName(steps[list[0]])} · {steps[list[0]].label} × {list.length}</summary>
          {list.map(jump)}
        </details>)}
    </details> : deferred.length || branches.length ? null : <p>{direct.length ? msg("Найдены вызовы, но чтение, запись и отправка данных не подтверждены.") :
      msg("За обработчиком нет распознанных вызовов. Проверьте его код.")}</p>}
    {!effect && <p className="summary-result">{contract?.result ? <>{contract.declared===false ? msg("Предполагаемый тип результата") : msg("Тип результата")} · <strong>{contract.result}</strong></> :
      msg("Тип результата не определён")}</p>}
    {!effect && contract?.lifecycle && <Lifecycle background={!!trigger && trigger.type!=="grpc"} facts={contract.lifecycle} open={line=>open(handler.target,line)}/>}
    {!!branches.length && <details>
      <summary>{msg("Ветви вне основного пути")} · {branches.length}</summary>
      <p>{msg("Показаны места вызовов в callback и catch. Выберите вызов для разбора ветки от начала запроса или откройте строку кода.")}</p>
      {branches.map(({owner,line,failure,label,parent,actionIndex},i)=><div className="summary-branch" key={i}>
        <Button className="summary-step" onClick={()=>explore(parent,actionIndex)} title={msg("Открыть ветку")}>
          <span><small>{failure ? msg("При ошибке") : msg("Внутри callback")} · {steps[parent].label}</small>{label}</span><Icon name="right"/>
        </Button>
        <Button variant="link" onClick={()=>open(owner,line)}><Icon name="file" size={14}/>L{line}</Button>
      </div>)}
    </details>}
    {!!gaps.length && <details className="summary-gaps">
      <summary>{msg("Переходы требуют проверки")} · {gaps.length}</summary>{gaps.map(jump)}
    </details>}
    {!!external.length && <details>
      <summary>{msg("Внешние библиотеки")} · {external.length}</summary>{external.map(jump)}
    </details>}
    {more && <p>{msg("Ещё не загружено шагов")} · {unloaded}</p>}
    {more && <Button variant="outline" onClick={extend}>{msg("Показать ещё шаги")}</Button>}
  </section>;
}
