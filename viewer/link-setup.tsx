import type {WorkspaceLink,WorkspaceSnapshot} from "../src/core/types";
import type {Move,Page} from "./catalog";
import {msg} from "./i18n";
import {Button} from "./ui";
import {Icon} from "./icon";

export function LinkSetup({workspace,page,move,links}:{
  workspace:WorkspaceSnapshot;page:Page;move:Move;links:WorkspaceLink[];
}) {
  const index=new Map(links.map(l=>[l.id,l]));
  const rules=workspace.localRules;
  const suggestions=(workspace.proposals ?? []).flatMap((p,i)=>{
    const calls=p.calls.flatMap(id=>index.get(id) ?? []);
    return calls.length ? [{p,calls,number:i+1}] : [];
  });
  const expanded=page.mode==="setup";
  return <>
    {rules && <div className="rules-source">
      <Icon name="config" size={15}/>
      <span>{msg("Правила связей")} · {workspace.environment} · .atlas/links.json
        {!!rules.skipped && <> · {msg("Вне выбранных проектов")} · {rules.skipped}</>}</span>
    </div>}
    {!!suggestions.length && <section className="link-setup">
      <Button aria-expanded={expanded} onClick={()=>move({...page,mode:expanded?undefined:"setup"})}>
        <Icon name="config"/><span>{msg("Проверить предложенные правила")} · {suggestions.length}</span>
        <Icon name="right"/>
      </Button>
      {expanded && <div>
        <p>{msg("Проверьте адреса. Домен может принадлежать вашей системе, а путь в файле деплоя может относиться к другому окружению.")}</p>
        <p>{msg("В папке сканирования запустите команду, подтвердите номера проверенных правил и повторите сканирование.")}</p>
        <code>atlas workspace setup</code>
        <ol>{suggestions.map(({p,calls,number})=><li key={number} value={number}>
          <strong>{p.from} → {p.kind==="route" ? p.target : p.client}</strong>
          {p.kind==="route" ? <>
            <p>{msg("В файле деплоя найден путь к маршруту")} · {p.variable}</p>
            <code>{p.basePath}</code>
            <small>{p.sites[0].file} · L{p.sites[0].startLine}</small>
          </> : <p>{p.from.endsWith("/*") ? msg("Внешний домен для всех приложений этого проекта?") :
            msg("Внешний домен для этого приложения?")}</p>}
          {calls.map(l=><Button variant="link" key={l.id} onClick={()=>move({tab:"map",mode:"links",project:l.source,pick:l.id})}>
            <Icon name="map" size={16}/><span>{l.caller.split("method:").at(-1)} · L{l.site.startLine}
              {l.review?.suffix && <small>{msg("Код добавляет")} {l.review.suffix}</small>}</span><Icon name="right" size={15}/>
          </Button>)}
        </li>)}</ol>
      </div>}
    </section>}
  </>;
}
