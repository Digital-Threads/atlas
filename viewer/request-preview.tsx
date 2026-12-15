import { msg } from "./i18n";
import { useMemo } from "react";
import { requestFlow, type FlowStep, type RequestIndex } from "../src/core/request-flow";
import { batchSize } from "./request-settings";
import type { Page } from "./catalog";
import { Icon } from "./icon";
import { Button, IconButton } from "./ui";
import "./request-preview.css";

type Props = {
  index: RequestIndex;
  page: Page;
  project?: string;
  hasEntries:boolean;
  move: (page: Page, replace?: boolean) => void;
  choose: (id: string, step: number) => void;
};

const names = {
  entry:msg("Запрос"), handler:msg("Обработчик"), call:msg("Вызывает метод"), external:msg("Обращается к API"),
  read:msg("Читает данные"), write:msg("Записывает данные"), publish:msg("Отправляет сообщение"), config:msg("Читает настройку"),
};

function examples(index:RequestIndex, project?:string, app?:string) {
  // Score only the immediate handler. Expand just the example currently on screen.
  const candidates = [];
  for (const route of index.routes) {
    if ((project && route.project!==project) || (app && (route.app?.id ?? "?")!==app) ||
      route.handlers.length!==1 || route.addressUnknown || route.type==="unresolved_operation" ||
      route.unknownConstraint || route.app?.prefixUnknown) continue;
    const method=index.methods[route.handlers[0].target];
    if (!method) continue;
    const direct=method.actions.some(a=>!a.site.context.length && !a.inferred &&
      (a.kind==="call" ? !!index.methods[a.target] : a.kind!=="config"));
    const score=(direct ? 8 : 0) + (/^(GET |Query )/.test(route.label) ? 2 : 0) +
      (route.app ? 1 : 0) - (/\/(health|metrics|ping)(\/|$)/i.test(route.label) ? 16 : 0);
    candidates.push({route,score});
  }
  return candidates.sort((a,b)=>b.score-a.score || a.route.label.length-b.route.label.length);
}

function branch(steps:FlowStep[],index:RequestIndex) {
  // A sibling or a grandchild would imply a different call site.
  const direct=steps.findIndex(s=>s.parent===1 && !s.inferred && s.order==="source" &&
    (s.kind==="call" ? !!index.methods[s.target] : s.kind!=="config"));
  const child=direct<0 ? steps.findIndex(s=>s.parent===1) : direct;
  return child<0 ? [0,1] : [0,1,child];
}

export function RequestPreview({index,page,project,move,choose,hasEntries}:Props) {
  const samples=useMemo(()=>examples(index,project,page.app),[index,project,page.app]);
  const position=Math.max(0,samples.findIndex(s=>s.route.id===page.sample));
  const route=samples[position]?.route;
  const flow=useMemo(()=>route && requestFlow(index,route.id,batchSize),[index,route]);
  if (!flow?.steps.length) return hasEntries ? <div className="preview-empty">
    <p>{msg("Нет примера с однозначным адресом и доступным кодом обработчика. Откройте список, чтобы проверить отдельный запрос.")}</p>
    <Button variant="link" onClick={()=>move({tab:"flows",project,app:page.app})}>{msg("К запросам")}<Icon name="right"/></Button>
  </div> : null;
  const ids=branch(flow.steps,index);
  const app=route.app?.name;
  const context=route.project && app?.startsWith(route.project+" / ") ? app :
    [route.project,app].filter(Boolean).join(" · ");
  function cycle(delta:number) {
    const next=samples[(position+delta+samples.length)%samples.length].route;
    move({...page,sample:next.id},true);
  }
  return <section className="request-preview" aria-label={msg("Пример из кода")}>
    <div className="preview-heading">
      <div><h3>{msg("Как обрабатывается запрос")}</h3>
        <small aria-live="polite">{[(msg("Пример")+" ")+(position+1)+(" "+msg("из")+" ")+samples.length,context].filter(Boolean).join(" · ")}</small>
      </div>
      {samples.length>1 && <div className="preview-controls">
        <IconButton variant="outline" name="left" label={msg("Предыдущий пример")} onClick={()=>cycle(-1)}/>
        <IconButton variant="outline" name="right" label={msg("Следующий пример")} onClick={()=>cycle(1)}/>
      </div>}
    </div>
    <div className="preview-branch">
      {ids.map(id=>{
        const step=flow.steps[id];
        const label=step.kind==="entry" ? (route.type==="graphql_operation" ? "GraphQL" : "HTTP") : names[step.kind];
        const hint=step.inferred?(" "+msg("· предположение")):step.order==="parallel"?(" "+msg("· параллельно")):
          step.order==="unknown"?(" "+msg("· возможная ветка")):step.condition?(" "+msg("· после успеха")):"";
        return <Button key={id} className="preview-node" onClick={()=>choose(route.id,id)}>
          <span>{label}{hint}</span><strong>{step.label}</strong>
        </Button>;
      })}
    </div>
    <div className="preview-footer">
      <small>{flow.steps.length>ids.length && <>{msg("Показано шагов")} · {ids.length} {msg("из")} {flow.steps.length}{flow.warnings.includes("limit") && "+"}. </>}
        {msg("Выберите шаг, чтобы открыть код.")}</small>
      <Button variant="primary" onClick={()=>choose(route.id,0)}>{msg("Открыть разбор")}<Icon name="right"/></Button>
    </div>
  </section>;
}
