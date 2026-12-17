import { serviceTitle } from "./topology";
import { Integrations } from "./integrations";
import { fieldText } from "./data-fields";
import { Rules } from "./rules";
import { useMemo, useState } from "react";
import { protocols, statuses } from "./labels";
import { effectLabel } from "./effect-label";
import { requestAdvice } from "../src/core/request-advice";
import { requestEffects } from "../src/core/request-effects";
import { TransactionEvidence, OtherPaths } from "./request-evidence";
import { Lifecycle } from "./handler-lifecycle";
import type { FlowStep, RequestIndex } from "../src/core/request-flow";
import { scheduleSummary } from "../src/core/infrastructure";
import { msg, locale } from "./i18n";
import { stepName } from "./scene";
import { Icon } from "./icon";
import { Button } from "./ui";

function TraceGuide({index,steps}:{index:RequestIndex;steps:FlowStep[]}) {
  const [entry,handler]=steps;
  const traceable=handler.rule==="handles" || handler.rule==="resolver";
  const report=location.protocol==="file:" ?
    location.pathname.match(/\/(\.atlas(?:\/[\w.-]+)*)\/viewer\/[^/]+$/)?.[1] : undefined;
  const from=JSON.stringify(entry.target), to=JSON.stringify(handler.target);
  const classes=[...new Set(steps.filter((step,i)=>i===1 || (step.parent===1 && step.kind==="call" && !step.remote))
    .map(s=>s.label.split(".")[0]).filter(name=>/^[A-Z_$][\w$]*$/.test(name)))];
  const automatic=handler.rule==="handles" && classes.length && classes[0]===handler.label.split(".")[0];
  const project=index.workspace ? index.routes.find(r=>r.id===entry.target)?.project : undefined;
  return <div className="trace-guide">
    {!handler.pathObservations && <p>{msg("Чтобы проверить ветвь, воспроизведите её в локальном тесте. Вызовы должны относиться к одному запросу.")}</p>}
    {traceable ? <details>
      <summary>{msg("Как записать вызовы этого запроса")}</summary>
      {automatic ? <>
        <p>{msg("Добавьте эту версию Atlas в зависимости тестового проекта. До app.init() укажите контроллер и сервисы из приложения NestJS с Express. Путь к отчёту задайте от папки запуска теста.")}</p>
        <code>{'import { attachNestRuntime } from "@dthreads/atlas"\n'+
          'const trace = await attachNestRuntime(app, {\n'+
          '  context: "test",\n'+
          (project ? '  project: '+JSON.stringify(project)+',\n' : '')+
          '  output: '+JSON.stringify(report ?? "<"+msg("папка отчёта")+">")+',\n'+
          '  instances: [\n'+classes.map(name=>'    app.get('+name+'),').join("\n")+'\n  ]\n})'}</code>
        <p>{msg("Выполните запрос и вызовите await trace.close(). Затем импортируйте журнал и откройте отчёт заново.")}</p>
        <code>atlas merge-runtime -o {report ?? "<"+msg("папка отчёта")+">"}</code>
        <small>{entry.target}</small>
      </> : <>
      <p>{msg("В тесте создайте RuntimeTracer. При входе в обработчик начните новую запись.")}</p>
      <code>{'import { RuntimeTracer } from "@dthreads/atlas"\n'+
        'const tracer = new RuntimeTracer()\n'+
        'const snapshot = '+JSON.stringify(index.snapshot)+'\n'+
        'const request = tracer.startTrace(snapshot, {\n  from: '+from+',\n  to: '+to+',\n  type: "handles",\n'+
        (index.workspace ? "  workspaceRevision: snapshot,\n" : "")+"})"}</code>
      <p>{msg("В начале каждого вызванного метода создайте дочернюю запись через request.child. Для следующего вызова используйте запись его родителя. Точные идентификаторы методов есть в graph.json.")}</p>
      <p>{msg("После теста выполните await tracer.flush() и загрузите журнал в папку этого отчёта.")}</p>
      <code>atlas merge-runtime -i .atlas/runtime.jsonl -o {report ?? "<"+msg("папка отчёта")+">"}</code>
    </>}
    </details> : <>
      <p>{msg("Для фоновых задач сверяйте журнал запуска, сообщение и обработчик. Для gRPC проверьте запись клиента и приём на сервере.")}</p>
      <small>span.snapshot{index.workspace && " · workspaceRevision"}</small><code>{index.snapshot}</code>
    </>}
  </div>;
}

// Keep effects tied to their own step. A traversal can have multiple leaves,
// and reaching the last item in the list says nothing about an HTTP response.
export function RequestSummary({steps,index,select,open,inspect,more,unloaded,extend,via,follow,effect,main,trigger}:{
  via?:number[]; effect?:boolean; follow:(via:number[],effect?:boolean,atCall?:boolean)=>void; main:()=>void;
  trigger?:RequestIndex["routes"][number]["trigger"];
  steps:FlowStep[]; index:RequestIndex; select:(step:number)=>void;
  inspect:(id:string)=>void; open:(owner:string,line:number)=>void; more:boolean; unloaded:string; extend:()=>void;
}) {
  const handler=steps[1];
  const [dataLimit,showData]=useState(12);
  const {deferred,departures,helpers,methods,storage}=useMemo(()=>{
    const methods=new Map<string,string>();
    if(handler && !via)methods.set(handler.target,handler.label);
    const hits=!via && handler && (!handler.gap || handler.gap.kind==="preview") ?
      requestEffects(index,handler.target,undefined,undefined,methods).effects : [];
    return {
      methods,storage:hits.filter(hit=>["write","read"].includes(hit.action.kind)),
      deferred:hits.filter(hit=>hit.branch),
      departures:hits.filter(({action})=>action.remote || action.kind==="publish" || action.kind==="external"),
      helpers:[...methods].filter(([id])=>index.methods[id]?.helper),
    };
  },[handler,via,index]);
  if (!handler) return null;
  const advice=requestAdvice(steps);
  const prompts={
    ambiguous:msg("У одной операции несколько обработчиков. Сверьте регистрацию приложений и адрес клиента, прежде чем менять код."),
    contract:msg("У клиента и возможного получателя разные версии контракта. Сравните поля запроса и ответа и проверьте обе версии в интеграционном тесте."),
    writeAndPublish:msg("В коде есть запись и отправка сообщения. Проверьте потерю события при сбое между ними и повторную обработку при повторной доставке."),
    repeatedRead:msg("Есть несколько мест чтения одной таблицы. Сравните фильтры и ветки. Если в одном запросе повторяется одинаковое чтение, проверьте возможность переиспользовать результат."),
    remoteFanout:msg("Путь затрагивает три или более сервисов. Измерьте время каждого вызова и проверьте, как обрабатывается таймаут одного из них."),
  };
  const contract=handler.contract;
  const tracked=steps.flatMap((step,i)=>step.observations ? [i] : []);
  const traced=tracked.filter(i=>steps[i].pathObservations);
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
    const {action,via}=hit;
    const {context,ownerPath}=effectLabel(index,handler,hit);
    return <Button key={via.join(".")} className="summary-step" onClick={()=>follow(via,true)}>
      <Icon name={action.kind==="write" ? "write" : "right"}/><span>
        {action.label}<small className="effect-owner">{ownerPath}</small>
        <small>{context} · {action.operation ?? action.site.file} · L{action.site.startLine}</small></span><Icon name="right"/>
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

    {!via && (deferred.length>0 || effects.length>0) && <div className="outcome-overview">
      <strong>{handler.label}</strong>
      {contract?.result && <span>{contract.declared===false ? msg("Предполагаемый тип результата") : msg("Тип результата")} · {contract.result}</span>}
      <span>{msg("Возможные действия")} · {effects.length}{deferred.length>0 && <> · {msg("Действия в других ветках")} · {deferred.length}</>}</span>
      {deferred.length>0 && <Button variant="link" onClick={()=>{
        const group=document.querySelector<HTMLDetailsElement>(".branch-destinations");
        if(group){group.open=true;group.querySelector("summary")?.focus();group.scrollIntoView({block:"start"});}
      }}>
        {msg("К действиям в ветках")}<Icon name="right"/></Button>}
    </div>}
    {!!advice.length && <details className="request-advice">
      <summary>{msg("Что проверить в коде")} · {advice.length}</summary>
      <p>{msg("Подсказки по показанным шагам. Ветки могут выполняться по отдельности. Выберите шаг, чтобы проверить место вызова.")}</p>
      {advice.map(({kind,steps:ids})=><div key={kind+ids[0]} data-reason={kind}>
        <strong>{prompts[kind]}</strong>
        {ids.map(jump)}
      </div>)}
    </details>}
    {!via && <Rules {...{methods,index,open}}/>}
    {!!storage.length && <details className="storage-effects">
      <summary>{msg("Все найденные чтения и записи")} · {storage.length}</summary>
      <p>{msg("Показан пример пути до каждого обращения в коде. Проверьте проект и условия выполнения.")}</p>
      {storage.slice(0,dataLimit).map(hit=>{
        const {action,owner,via}=hit;
        return <Button className="summary-step" key={via.join(".")} onClick={()=>follow(via,true)}>
          <Icon name={action.kind==="read"?"read":"write"}/><span><small>{action.kind==="read"?msg("Чтение"):msg("Запись")}{hit.conditional && " · "+msg("По условию")}</small>
            {action.label}{action.site.fields && <small>{fieldText(action.site.fields)}</small>}<small>{index.methods[owner].file} · L{action.site.startLine}</small></span><Icon name="right"/>
        </Button>;
      })}
      {storage.length>dataLimit && <Button variant="link" onClick={()=>showData(dataLimit+12)}>{msg("Ещё результаты")}</Button>}
    </details>}
    {!!departures.length && <details className="request-departures">
      <summary>{msg("Вызовы сервисов и сообщения")} · {departures.length}</summary>
      <p>{msg("Выберите действие, чтобы увидеть путь от входа. Условные ветки могут исключать друг друга.")}</p>
      {departures.map(hit=>{
        const {action,via}=hit;
        const {remote}=action;
        const {context,caller,kind}=effectLabel(index,handler,hit);
        return <Button key={via.join(".")} className="summary-step" onClick={()=>follow(via,true,!!remote)}>
          <Icon name="right"/><span>
            <small>{remote ? protocols[remote.protocol]+" · "+(remote.automatic?msg("Найдено автоматически по коду"):statuses[remote.status]) : kind}</small>
            {remote?.review?.factories && <small>{msg("Проверить версии контракта")} · {remote.review.factories.client} → {[...new Set(Object.values(remote.review.factories.servers))].join(", ")}</small>}
            {remote ? serviceTitle(remote)+" · "+remote.operation : action.label}
            <small>{[context,caller,"L"+action.site.startLine].filter(Boolean).join(" · ")}</small>
            {remote?.addressConflict && <small>{msg("Адрес на сервере")} · {remote.addressConflict.operation}</small>}
          </span>
        </Button>;
      })}
    </details>}
    {!via && <Integrations {...{index,methods,open,inspect}}/>}
    {!!helpers.length && <details className="request-helpers">
      <summary>{msg("Функции в цепочке")} · {helpers.length}</summary>
      <p>{msg("Откройте код функции, чтобы проверить условия и возвращаемые значения. Список включает отдельные ветки.")}</p>
      {helpers.map(([id,label])=>{
        const {file,line}=index.methods[id];
        return <Button key={id} className="summary-step" onClick={()=>open(id,line)}>
          <Icon name="call"/><span>{label}<small>{file} · L{line}</small></span><Icon name="right"/>
        </Button>;
      })}
    </details>}
    <details className="execution-facts">
      <summary>{!tracked.length ? msg("По коду · как проверить выполнение?") :
        traced.length ? msg("Шагов с наблюдением от входа")+" · "+traced.length :
          msg("Есть отдельные наблюдения")}</summary>
      <p>{!tracked.length ? msg("Для показанных шагов нет точных наблюдений. Условия и обработчики ошибок могут изменить путь.") :
        msg("Каждый шаг проверяется отдельно. Соседние ветви могли выполняться в разных запросах.")}</p>
      {tracked.map(i=><Button key={i} className="summary-step" onClick={()=>select(i)}>
        <b>{i+1}</b><span><small>{steps[i].pathObservations ?
          msg("Сколько раз дошли от входа до шага")+" · "+steps[i].pathObservations :
          msg("Только отдельный вызов")+" · "+steps[i].observations}</small>{steps[i].label}</span><Icon name="right"/>
      </Button>)}
      <TraceGuide index={index} steps={steps}/>
    </details>
    {trigger && <p>{trigger.type==="grpc" ? "gRPC" : trigger.type==="scheduled_job" ? msg("По расписанию") : msg("При получении сообщения")}
      {trigger.schedule && " · "+[scheduleSummary({expression:trigger.schedule},locale),trigger.schedule].filter(Boolean).join(" · ")}
      {trigger.disabled ? " · "+msg("Отключено в коде") : (trigger.uncertain || handler.conditionalRegistration) && <>
        {" · "+msg("Подключается по условию")}<br/>
        {handler.registrationSites?.map(({file,line},i)=><span key={i}>{file} · L{line}<br/></span>)}
        {msg("Проверьте регистрацию обработчика в модуле и журнал запуска для выбранного окружения.")}
      </>}</p>}
    {effect ? <>
      {jump(steps.length-1)}
      <p>{msg("Показан один возможный путь до выбранного действия. Другие вызовы скрыты.")}</p>
      {steps.at(-1)?.kind==="write" && <p>{msg("Вызов записи в коде не гарантирует сохранение данных. Транзакция может откатиться.")}</p>}
      <Button variant="link" onClick={main}>{msg("Открыть основной путь")}</Button>
    </> : via && <p>{msg("Ветвь может не выполниться. Тип результата относится к исходному запросу.")}</p>}
    {effect && via && <OtherPaths index={index} handler={handler.target} via={via} follow={follow}/>}
    {jump(1)}
    <TransactionEvidence {...{index,steps,open,effect}}/>
    {effect && steps.map((step,i)=>(step.branch && i!==steps.length-1 || step.guards?.some(g=>g.kind!=="join" && g.kind!=="try")) ?
      <div className="summary-branch" key={step.id}>{jump(i)}
        <Button variant="link" onClick={()=>open(step.evidence[0].owner,step.guards?.find(g=>g.kind!=="join" && g.kind!=="try")?.line ?? step.evidence[0].lines[0])}>
          <Icon name="file" size={14}/>{msg("Код")}
        </Button>
      </div> : null)}
    {steps.flatMap((s,i)=>s.unresolvedCalls?.map((gap,j)=>
      <Button key={i+"-"+j} className="summary-step unresolved-call" onClick={()=>select(i)}>
        <span><small>{msg("Не удалось определить следующий вызов")} · {s.label}</small>{gap.expression} · L{gap.line}</span><Icon name="right"/>
      </Button>)??[])}
    {!effect && contract?.lifecycle && <Lifecycle facts={contract.lifecycle} inspect={open}/>}
    {contract?.inputs.length ? <p>{msg("Тип входных данных")} · <strong>{contract.inputs.join(", ")}</strong></p> : null}
    {!contract?.lifecycle && contract?.checks.length ? <p>{msg("Декораторы метода")} · {contract.checks.join(", ")}</p> : null}
    {!!writes.length && <details open={writes.length<=3} className="summary-writes branch-destinations">
      <summary>{msg("Возможные записи в отдельных ветках")} · {writes.length}</summary>
      <p>{msg("Показан один пример пути к каждому месту вызова в ветке.")} {msg("Откройте запись, чтобы проверить условия в коде. Какая ветка выполнилась, по снимку определить нельзя.")}</p>
      {writes.map(destination)}
    </details>}
    {!!other.length && <details className="branch-destinations">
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
    </details> : deferred.length || branches.length || handler.unresolvedCalls?.length ? null : <p>{direct.length ? msg("Найдены вызовы, но чтение, запись и отправка данных не подтверждены.") :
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
