import type { RequestEffect } from "../src/core/request-effects";
import type { RequestIndex } from "../src/core/request-flow";
import { msg } from "./i18n";

// Recover the names from the exact path used to open this effect. A method
// can be reached from both a normal callback and a failure handler.
export function effectLabel(index:RequestIndex,handler:{target:string;label:string},hit:RequestEffect) {
  let current=handler;
  const path=[handler.label];
  for (const pos of hit.via.slice(0,-1)) {
    const next=index.methods[current.target]?.actions[pos];
    if (!next) break;
    current=next;
    path.push(next.label);
  }
  const action=hit.action;
  const kind=action.remote ? msg("Между сервисами") : action.kind==="write" ? msg("Запись") :
    action.kind==="read" ? msg("Чтение") : action.kind==="publish" ? msg("Сообщение") : msg("Внешний API");
  const context=[hit.branch==="catch" && msg("При ошибке"),hit.branch==="callback" && msg("Внутри callback"),
    hit.conditional && msg("По условию")].filter(Boolean).join(" · ");
  return {kind,context,caller:current.label,path,ownerPath:path.slice(-2).join(" → ")};
}
