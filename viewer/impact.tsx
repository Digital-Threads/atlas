import { msg } from "./i18n";
import { useMemo, useState } from "react";
import { getImpact, impactMarkdown, reviewImpact, type CatalogIndex, type ImpactKind,
  type ImpactPath, type ImpactResult, type Item } from "../src/core/impact";
import type { Page } from "./catalog";
import { Icon } from "./icon";
import { reasons } from "./labels";
import { Button, Select } from "./ui";
import "./impact.css";

const names:Record<ImpactKind,string> = {
  field:msg("Чтение поля"), operation:msg("Зависимость от RPC"), read:msg("Чтение"), write:msg("Запись"),
  call:msg("Вызов"), receive:msg("Получение"), publish:msg("Публикация"), potential:msg("Возможное влияние"),
};
const advice:Record<ImpactKind,string> = {
  field:msg("Сверьте ответ с изменённым полем и со значением по умолчанию."),
  operation:msg("Проверьте преобразование ответа и косвенные обращения к полю."),
  read:msg("Сравните результат чтения до и после изменения."),
  write:msg("Проверьте сохранённые значения и откат при ошибке."),
  call:msg("Сравните ответ и обработку ошибок для этого входа."),
  receive:msg("На тестовом стенде повторите событие и проверьте защиту от дублей."),
  publish:msg("Сверьте отправляемые данные с контрактом подписчика."),
  potential:msg("Проверьте динамические связи и воспроизведите сценарий вручную."),
};
const warnings:Record<string,string> = {
  incomplete_workspace:msg("Часть системы не подтверждена."), contract_uncertain:msg("Связь с версией контракта не подтверждена."),
  table_only:msg("Видны обращения к таблице. Какие из них затрагивают колонку, неизвестно."),
  cycle:msg("Обход остановлен на цикле."),depth:msg("Достигнута заданная глубина."),limit:msg("Достигнут лимит путей."),
  missing_source:msg("Часть исходников недоступна."),unknown_project:msg("Проект отсутствует в снимке."),
};
function describeGaps(gaps:ImpactResult["gaps"]) {
  if (!gaps) return warnings.incomplete_workspace;
  return [gaps.missing && (msg("Недоступно проектов ·")+" ")+gaps.missing,
    gaps.unresolved && (msg("Без подтверждённого адресата ·")+" ")+gaps.unresolved,
    gaps.external && (msg("Внешних направлений ·")+" ")+gaps.external,
    gaps.packages && (msg("Без подтверждённой версии ·")+" ")+gaps.packages,
    gaps.issues && (msg("Замечаний по составу ·")+" ")+gaps.issues].filter(Boolean).join(". ");
}
export const testBasis = { call:msg("Вызов"), declaration:msg("Объявление"), import:msg("Импорт"), unknown:msg("Связь без строки") };
type Visit = (item:Item,line?:number)=>void;
type Props = { item:Item; catalog:CatalogIndex; page:Page; move:(value:Page)=>void; visit:Visit };

function download(result:ImpactResult,access?:string) {
  const href = URL.createObjectURL(new Blob([impactMarkdown(result,access)], {type:"text/markdown"}));
  const a = document.createElement("a");
  a.href = href;
  a.download = "atlas-impact.md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 5000);
}

function Proof({path,catalog,visit}:{path:ImpactPath;catalog:CatalogIndex;visit:Visit}) {
  const {source,contract:rpc,delivery}=path;
  const caller=rpc && catalog.nodes.get(rpc.caller);
  const code=path.kind==="field" ? rpc?.lines[0] : rpc?.call.startLine;
  const line=caller?.id===source.id ? code : undefined;
  return <div className="ia-proof" data-source={source.id}>
    <Button className="lib-row" onClick={()=>visit(source,line)}>
      <Icon name={source.type==="method" ? "call":delivery ? "publish":"entry"}/>
      <span>{source.label}
        {path.inferred && !delivery && !["operation","potential"].includes(path.kind) && <small className="ia-caution">{msg("По косвенным признакам")}</small>}
        {delivery && <small>{msg("Группа")+" "}{delivery.group}{" "+msg("· Реплик")+" "}{delivery.replicas ?? "?"} · {delivery.cluster}</small>}
        {path.outbox && <small>{msg("Через outbox ·")+" "}{path.outbox}</small>}
        <small>{path.path.slice(1).map(id=>catalog.nodes.get(id)?.label ?? id).join(" → ")}</small>
      </span>
      <Icon name="right"/>
    </Button>
    {rpc && caller && <div className="ia-reason">
      <Button variant="link" onClick={()=>visit(caller,code)}>
        <Icon name="file" size={14}/>{rpc.call.file} · {path.kind==="field" ? rpc.lines.map(l=>"L"+l).join(", ") : "L"+code}
      </Button>
      <small>{msg("Пакет")+" "}{rpc.packageVersion ?? "?"} · Lock {rpc.installed ?? "?"}{" "+msg("· Схема")+" "}{rpc.version ?? "?"}</small>
      {rpc.reason && <small className="ia-caution">{reasons[rpc.reason] ?? rpc.reason}</small>}
    </div>}
  </div>;
}

function Checks({review,visit,catalog}:{review:ReturnType<typeof reviewImpact>;visit:Visit;catalog:CatalogIndex}) {
  const {tests,checks}=review;
  return <>
    <h3>{msg("Связанные тесты")+" "}<small>{tests.length}</small></h3>
    <small>{tests.length ? msg("По исходникам. Данных о запуске и покрытии нет.") : msg("В этой области связанные тесты не найдены.")}</small>
    {tests.map(t=><div className="ia-test" key={t.id}>
      <Button className="lib-row" onClick={()=>visit(t)}><Icon name="file"/><span>{t.file ?? t.label}</span><Icon name="right"/></Button>
      {t.evidence.slice().sort((a,b)=>(a.line ?? 0)-(b.line ?? 0)).map(s=>{
        const target=catalog.nodes.get(s.targetId);
        return target && <Button key={s.edgeId+s.basis+s.line} variant="link" onClick={()=>visit(target)}>
          <span>{s.line ? "L"+s.line : "—"}</span>{testBasis[s.basis]} · {target.label}
        </Button>;
      })}
    </div>)}
    <h3>{msg("Проверить вручную")+" "}<small>{checks.length}</small></h3>
    {checks.map(c=>{
      const target=catalog.nodes.get(c.id);
      return target && <Button key={c.id+c.kind} className="lib-row" onClick={()=>visit(target)}>
        <Icon name="path"/><span>{c.label}<small>{advice[c.kind]}</small></span><Icon name="right"/>
      </Button>;
    })}
  </>;
}

const depths=["1","2","4","8","12","20","32"];

export function Impact({item,catalog,page,move,visit}:Props) {
  const depth=depths.includes(page.impactDepth ?? "") ? page.impactDepth : "12";
  const project=page.consumer;
  const result=useMemo(()=>getImpact(catalog,item.id,{project,depth:Number(depth)}),[catalog,item.id,project,depth]);
  const {paths,groups}=result;
  const kinds=[...new Set(groups.map(g=>g.kind))];
  const access=kinds.find(k=>k===page.access);
  const compare=item.type==="rpc_field" && kinds.length>1 && kinds.length<=3 && groups.every(g=>g.entries.length);
  const count=(kind?:ImpactKind)=>new Set(groups.filter(g=>!kind || g.kind===kind).flatMap(g=>g.entries)).size;
  const review=reviewImpact(result,access);
  const visible=groups.filter(g=>!access || g.kind===access);
  const filtered=paths.filter(p=>!access || access===p.kind);
  const entries=new Set(visible.flatMap(g=>g.entries));
  const [limit,setLimit]=useState(20);
  const checks=page.review==="tests";
  const change=(next:Partial<Page>)=>{setLimit(20);move({...page,access:undefined,...next});};
  const ordered=filtered.slice().sort((a,b)=>kinds.indexOf(a.kind)-kinds.indexOf(b.kind) ||
    Number(entries.has(b.source.id))-Number(entries.has(a.source.id)));
  const shown=ordered.slice(0,limit);
  return <section className="ia" aria-label={msg("Анализ влияния")}>
    <div className="ia-filters">
      {!!catalog.projects?.length && <label>{msg("Потребители")}<Select label={msg("Проект потребителя")} value={project ?? ""} onChange={e=>change({consumer:e.target.value})}>
          <option value="">{msg("Все проекты")}</option>
          {catalog.projects.map(id=><option key={id}>{id}</option>)}
        </Select>
      </label>}
      <label>{msg("Глубина")}<Select label={msg("Глубина поиска")} value={depth} onChange={e=>change({impactDepth:e.target.value})}>
          {depths.map(d=><option key={d}>{d}</option>)}
        </Select>
      </label>
      {compare && <div className="ia-compare" role="group" aria-label={msg("Вид влияния")}>
        <Button aria-pressed={!access} onClick={()=>change({})}>{msg("Все")+" "}<b>{count()}</b></Button>
        {kinds.map(k=><Button key={k} aria-pressed={access===k} onClick={()=>change({access:k})}>
          {k==="field" ? msg("Читают поле") : k==="operation" ? msg("Только RPC") : msg("Возможно")} <b>{count(k)}</b>
        </Button>)}
      </div>}
      {!!paths.length && !compare && <Select label={msg("Вид влияния")} value={access ?? ""} onChange={e=>change({access:e.target.value})}>
        <option value="">{msg("Все виды влияния")}</option>
        {kinds.map(k=><option key={k} value={k}>{names[k]}</option>)}
      </Select>}
    </div>
    <div className="ia-counts" aria-live="polite">
      <span>{msg("Входов")+" "}<b>{entries.size}</b>{" "+msg("· Путей")+" "}<b>{filtered.length}</b></span>
      <Button variant="link" aria-label={msg("Скачать Markdown")} onClick={()=>download(result,access)}><Icon name="file" size={14}/>{msg("Скачать Markdown")}</Button>
    </div>
    {result.warnings.length>0 && <div className="ia-note"><Icon name="warn" size={15}/>
      <span>{result.warnings.map(w=>w==="incomplete_workspace" ? describeGaps(result.gaps) : warnings[w] ?? w).join(" ")}</span></div>}
    <div className="ia-tabs" role="group" aria-label={msg("Результат анализа")}>
      <Button aria-pressed={!checks} onClick={()=>move({...page,review:undefined})}>{msg("Пути")}</Button>
      <Button aria-pressed={checks} onClick={()=>move({...page,review:"tests"})}>{msg("Проверки ·")+" "}{review.tests.length+review.checks.length}</Button>
    </div>
    {checks ? <Checks {...{catalog,visit,review}}/> : <>
      {!paths.length && <div className="ia-empty">
        <p>{msg("В пределах поиска пути не найдены. Проверьте внешние вызовы и динамические связи вручную.")}</p>
        {(project || depth!=="12") && <Button variant="outline" onClick={()=>change({consumer:undefined,impactDepth:undefined})}>{msg("Расширить поиск")}</Button>}
      </div>}
      {visible.map(g=>{
        const rows=shown.filter(p=>p.kind===g.kind && p.source.project===g.project);
        if (!rows.length) return null;
        const direct=rows.filter(p=>g.entries.includes(p.source.id));
        const secondary=direct.length ? rows.filter(p=>!g.entries.includes(p.source.id)) : [];
        return <section className="ia-group" key={g.kind+"/"+g.project} data-kind={g.kind} data-project={g.project}>
          <div className="ia-group-title">
            <span>{names[g.kind]} {g.project && <b className="lib-type">{g.project}</b>}</span>
            <small>{msg("Входов")+" "}{g.entries.length}{" "+msg("· Путей")+" "}{g.count}</small>
          </div>
          {g.kind==="operation" && item.type==="rpc_field" && <p>{msg("Клиент вызывает операцию. Прямого чтения поля в коде не найдено.")}</p>}
          {g.kind==="receive" && <p>{msg("Подписка указана в коде или настройках. Доставка не проверена.")}</p>}
          {(direct.length ? direct : rows).map((path,i)=><Proof key={i} {...{path,catalog,visit}}/>)}
          {secondary.length>0 && <details className="ia-extra">
            <summary>{msg("Промежуточные пути ·")+" "}{secondary.length}</summary>
            {secondary.map((path,i)=><Proof key={i} {...{path,catalog,visit}}/>)}
          </details>}
        </section>;
      })}
      {filtered.length>limit && <Button variant="outline" onClick={()=>setLimit(limit+40)}>{msg("Ещё пути")}</Button>}
    </>}
  </section>;
}
