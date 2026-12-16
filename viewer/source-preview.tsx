import { msg } from "./i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Item } from "../src/core/impact";
import { Icon } from "./icon";
import { Button } from "./ui";

interface Excerpts {
  revision: string;
  project?: string;
  previews: Record<string,string>;
}
declare global {
  interface Window { __ATLAS_METHODS__?: Excerpts }
}

const pending = new Map<string,Promise<Excerpts>>();
const loaded = new Map<string,Excerpts>();
class DifferentSnapshot extends Error {}

function load(key:string, revision:string, project?:string, file?:string) {
  const cached = loaded.get(key);
  if (cached) return Promise.resolve(cached);
  const existing = pending.get(key);
  if (existing) return existing;
  const request = new Promise<Excerpts>((accept,reject) => {
    // Each workspace script writes to its own DOM element, even if a later
    // selection finishes first. Older, single-file reports use the global.
    if (file !== undefined && !/^method-data\.[a-f0-9]{32}\.js$/.test(file)) {
      reject(new Error());
      return;
    }
    const script: HTMLScriptElement & {atlasMethods?: Excerpts} = document.createElement("script");
    if (!file) delete window.__ATLAS_METHODS__;
    script.src = "./" + (file ?? "method-data.js");
    const finish = () => {
      clearTimeout(timer);
      script.onerror = script.onload = null;
      script.remove();
    };
    const fail = () => { finish(); reject(new Error()); };
    const timer = setTimeout(fail,12000);
    script.onerror = fail;
    script.onload = () => {
      const data = file ? script.atlasMethods : window.__ATLAS_METHODS__;
      finish();
      if (!data?.previews || typeof data.previews !== "object") return reject(new Error());
      if (data.revision !== revision || (file && data.project !== project)) return reject(new DifferentSnapshot());
      loaded.set(key,data);
      accept(data);
    };
    document.head.append(script);
  }).finally(() => pending.delete(key));
  pending.set(key,request);
  return request;
}

export function previewData(revision:string,project?:string,file?:string) {
  return load(JSON.stringify([revision,file,file && project]),revision,project,file);
}

export function SourcePreview({item,line,revision,file,code}:{
  item:Item; line?:string; revision:string; file?:string; code?:string;
}) {
  const key = JSON.stringify([revision,file,file && item.project]);
  const [open,setOpen] = useState(!!line);
  const [data,setData] = useState(()=>loaded.get(key));
  const [error,setError] = useState<Error>();
  const summary = useRef<HTMLElement>(null);
  const current = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open || code !== undefined || data || error) return;
    let active = true;
    load(key,revision,item.project,file).then(
      result => { if (active) setData(result); },
      reason => { if (active) setError(reason); },
    );
    return () => { active = false; };
  },[open,key,code,data,error,revision,item.project,file]);

  const preview = code ?? data?.previews[item.id];
  useLayoutEffect(() => {
    const element = current.current;
    if (element?.parentElement) element.parentElement.scrollTop = Math.max(0,element.offsetTop - 64);
  },[preview,line,open]);
  const changed = error instanceof DifferentSnapshot;
  const lines=preview?.split("\n");
  const offset=Number(line)-(item.line ?? 1);
  const outside=line && lines && (!Number.isSafeInteger(offset) || offset<0 || offset>=lines.length);
  return <details className="lib-code" open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary ref={summary}><Icon name="call"/>{msg("Исходный код")}<Icon name="right"/></summary>
    {open && (error ? <div className="lib-code-state">
      <span role="alert"><Icon name="warn"/>{changed
        ? msg("Код из другого снимка или проекта. Проверьте версию отчёта.")
        : msg("Не удалось открыть код. Проверьте, что все файлы отчёта на месте.")}</span>
      <Button variant="outline" onClick={()=>{
        summary.current?.focus({preventScroll:true});
        setError(undefined);
      }}>{msg("Загрузить снова")}</Button>
    </div> : lines ? <>
      {preview?.endsWith("\n...") && <p>{msg("Конец кода не вошёл в снимок. Сверьте полный файл.")}</p>}
      {outside && <p role="status">{msg("Указанная строка не вошла во фрагмент. Показан доступный код метода.")}</p>}
      <pre tabIndex={0}>{lines.map((text,i) => {
        const number = (item.line ?? 1) + i;
        const selected = Number(line) === number;
        return <span key={i} ref={selected ? current : null} className={selected ? "highlight" : ""}>
          <b>{number}</b><code>{text || " "}</code></span>;
      })}</pre></> : data ? <p>{msg("Фрагмента кода в снимке нет.")}</p> :
      <div className="lib-code-state" role="status">
        <span><Icon name="clock"/>{msg("Загрузка кода")}{item.project && " · " + item.project}…</span>
        <i aria-hidden="true"/><i aria-hidden="true"/><i aria-hidden="true"/>
      </div>)}
  </details>;
}
