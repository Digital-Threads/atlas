import type {WorkspaceLink} from "../src/core/types";
import {msg} from "./i18n";
import {Button} from "./ui";
import {reasons} from "./labels";

export function registrationIssue(link:WorkspaceLink) {
  return link.reason==="client_registration_conflict" || link.reason==="client_registration_unverified";
}

export function ReviewReason({link}:{link:WorkspaceLink}) {
  const {reason,review}=link;
  if(!reason || review?.factories || (link.configuration && reason==="missing_binding"))return null;
  if(review?.deployment && reason!=="unknown_service" && !registrationIssue(link))return null;
  return <p>{reasons[reason]}</p>;
}

const titles={
  outside:msg("Сервис не найден среди проектов"),
  no_source:msg("В проекте нет исходников сервера"),
  missing_method:msg("Метод не найден в этой ревизии"),
  candidate:msg("Возможный получатель из настроек"),
  uncertain:msg("Адрес зависит от окружения"),
};
const help={
  outside:msg("Имя сервиса из настроек не совпало ни с одним выбранным проектом. Добавьте проект или укажите его имя в правилах связей."),
  no_source:msg("В скан попали только вспомогательные файлы. Проверьте ветку, наличие исходников и правила исключения."),
  missing_method:msg("Сверьте ревизию сервера с версией клиента. Проверьте, в какой ветке зарегистрирован этот метод."),
  candidate:msg("Проверьте адрес в нужном окружении. Имя сервиса в файле развёртывания совпадает с проектом."),
  uncertain:msg("В настройках несколько вариантов адреса или выражение. Уточните окружение и проверьте привязку."),
};

export function deploymentTitle(link:WorkspaceLink) {
  const hint=link.review?.deployment;
  return hint && titles[hint.state];
}

export function DeploymentEvidence({link}:{link:WorkspaceLink}) {
  const hint=link.review?.deployment;
  if(!hint)return null;
  return <section className="review-binding deployment-proof">
    <strong>{titles[hint.state]}</strong>
    <code>{hint.variable}{hint.project && <> → {hint.project}{hint.commit && " · "+hint.commit.slice(0,8)}</>}</code>
    <p>{help[hint.state]}</p>
    {hint.collection && <small>{msg("Найдена регистрация коллекции Payload")} · {hint.collection.slug}</small>}
    {hint.sites.map(s=><small key={s.file}>{s.file} · L{s.startLine}</small>)}
  </section>;
}

export function ProtoComparison({link,id}:{link?:WorkspaceLink;id:string}){
  const result=link?.review?.protoFiles?.[id];
  if(!result)return null;
  return <small className="proto-file-proof">{result==="same" ?
    msg("Файл .proto с этой операцией совпадает у клиента и сервера. Импорты и адрес проверьте отдельно.") :
    msg("Файлы .proto различаются. Сравните поля запроса и ответа этой операции.")}</small>;
}

function address(link:WorkspaceLink) {
  return link.review?.deployment?.variable ?? link.grpcClients?.flatMap(c=>c.variables)
    .find(name=>/_(HOST|URL|ENDPOINT|ADDRESS)$/.test(name)) ?? link.configuration?.variable ??
    (link.client.startsWith("env:") ? link.client.slice(4) : link.client);
}

export function ReviewGroups({links,select}:{links:WorkspaceLink[];select:(variable:string)=>void}){
  const groups=new Map<string,WorkspaceLink[]>();
  for(const link of links) {
    if(!link.review || link.status!=="unresolved")continue;
    const key=address(link);
    if(!key)continue;
    const entries=groups.get(key)??[];
    entries.push(link);
    groups.set(key,entries);
  }
  if(!groups.size)return null;
  return <details className="review-groups" open={groups.size<=5}>
    <summary>{msg("С чего начать проверку")} · {groups.size}</summary>
    <p>{msg("Выберите настройку или клиент, чтобы увидеть связанные вызовы. Сверяйте адрес отдельно для каждого приложения.")}</p>
    <div>{[...groups].sort((a,b)=>b[1].length-a[1].length).map(([name,items])=>{
      const projects=new Set(items.map(i=>i.source));
      const states=new Set(items.map(deploymentTitle));
      const title=states.size===1 && deploymentTitle(items[0]);
      return <Button key={name} variant="outline" onClick={()=>select(name)}>
        <span>{name}<small>{title || msg("Проектов ·")+" "+projects.size}</small></span>
        <small>{msg("Вызовов ·")} {items.length}</small>
      </Button>;
    })}</div>
  </details>;
}
