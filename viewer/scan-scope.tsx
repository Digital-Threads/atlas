import type {RequestIndex} from "../src/core/request-flow";
import type {WorkspaceSnapshot} from "../src/core/types";
import type {Move} from "./catalog";
import {msg} from "./i18n";
import {Button} from "./ui";

export function ScanScope({index,workspace,move}:{index:RequestIndex;workspace:WorkspaceSnapshot;move:Move}) {
  const {projects,discovery,environment}=workspace;
  const samples=new Map<string,string>();
  for (const route of [...index.routes,...index.background ?? []]) {
    if (route.project && !samples.has(route.project))
      samples.set(route.project,[route.app?.name,route.label].filter(Boolean).join(" · "));
  }
  const unavailable=projects.filter(p=>!p.available);
  return <details className="scan-scope">
    <summary>{msg("Состав сканирования")} · {environment}
      {!!discovery?.unselected.length && " · "+msg("Не выбрано")+" "+discovery.unselected.length}
      {!!discovery?.unrecognized.length && " · "+msg("Без признаков проекта")+" "+discovery.unrecognized.length}
      {!!unavailable.length && " · "+msg("Недоступны")+" "+unavailable.length}
    </summary>
    {discovery && <>
      {!!discovery.unselected.length && <p>{msg("Не выбрано")} · {discovery.unselected.join(", ")}</p>}
      {!!discovery.unrecognized.length && <p>{msg("Без признаков проекта")} · {discovery.unrecognized.join(", ")}</p>}
      <p>{msg("Исключено правилами при поиске проектов")} · {discovery.ignored}. {msg("Скрытые папки и символические ссылки пропускаются.")}</p>
    </>}
    <p>{msg("Выберите проект для просмотра его запросов, фоновых задач и файлов.")}</p>
    <div>{projects.map(p=><Button key={p.id} className="lib-row" onClick={()=>move({tab:"map",mode:"projects",project:p.id})}>
      <span><strong>{p.id}</strong><small>{p.available ? samples.get(p.id) ?? msg("Файлов")+" "+p.files : msg("Нет доступа к проекту")}</small></span>
    </Button>)}</div>
  </details>;
}
