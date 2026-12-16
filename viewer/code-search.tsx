import { useEffect, useState } from "react";
import type { CatalogIndex, Item } from "../src/core/impact";
import type { RequestIndex } from "../src/core/request-flow";
import { previewData } from "./source-preview";
import { msg } from "./i18n";
import { Button } from "./ui";
import { Icon } from "./icon";

type Hit={item:Item;line:number;text:string};
type Matches={hits:Hit[];total:number;missing:number;partial:number;failed:boolean};

export function CodeSearch({catalog,index,items,query,visit}:{
  catalog:CatalogIndex; index:RequestIndex; items:Item[]; query:string; visit:(item:Item,line:number)=>void;
}) {
  const [results,setResults]=useState<Matches>();
  const [limit,setLimit]=useState(30);
  const [attempt,retry]=useState(0);
  const term=query.trim().toLowerCase();
  useEffect(()=>{
    if(term.length<3)return;
    let active=true;
    async function lookup() {
      const hits:Hit[]=[];
      let total=0,missing=0,partial=0,failed=false;
      const excerpts=new Map<string,Record<string,string>>();
      // Only load the selected projects, after an explicit request. A missing
      // chunk should not suppress hits from the other projects or the flow index.
      const methods=items.filter(item=>item.type==="method" || item.type==="function");
      const projects=new Set(methods.filter(m=>m.line && !index.methods[m.id]?.code).map(m=>m.project));
      await Promise.all([...projects].map(async project=>{
        const file=project ? catalog.previewFiles?.[project] : undefined;
        try {
          const data=await previewData(catalog.revision,project,file);
          excerpts.set(project ?? "",data.previews);
        } catch { failed=true; }
      }));
      for(let i=0;i<methods.length;i++) {
        if(i && i%800===0)await new Promise(resolve=>setTimeout(resolve,0));
        if(!active)return;
        const item=methods[i];
        const code=index.methods[item.id]?.code || excerpts.get(item.project ?? "")?.[item.id];
        if(!code){missing++;continue;}
        total++;
        if(code.endsWith("\n..."))partial++;
        if(!code.toLowerCase().includes(term))continue;
        code.split(/\r?\n/).forEach((text,offset)=>{
          if(text.toLowerCase().includes(term))hits.push({item,line:(item.line ?? 1)+offset,text:text.trim()});
        });
      }
      if(active)setResults({hits,missing,total,partial,failed});
    }
    const timer=setTimeout(lookup,220);
    return ()=>{active=false;clearTimeout(timer);};
  },[term,items,index,catalog,attempt]);
  return <section className="code-results">
    <p>{msg("Ищем точный текст в сохранённых фрагментах методов и функций без учёта регистра. Совпадение строки не доказывает вызов.")}</p>
    <p role="status">{term.length<3 ? msg("Введите хотя бы три символа.") : !results ? msg("Поиск по коду…") :
      <>{msg("Найдено строк")} · {results.hits.length} / {msg("Проверено фрагментов")} · {results.total}
        {!!results.partial && <> · {msg("Из них обрезано")} · {results.partial}</>}
        {!!results.missing && <> · {msg("Без доступного кода")} · {results.missing}</>}</>}</p>
    {results?.failed && <Button variant="link" onClick={()=>{setResults(undefined);retry(attempt+1);}}>{msg("Загрузить снова")}</Button>}
    {!!results?.hits.length && <div className="lib-results">
      {results.hits.slice(0,limit).map(({item,line,text})=>
        <Button className="lib-row" key={item.id+":"+line} onClick={()=>visit(item,line)}>
          <Icon name="call"/><span><strong>{item.label}</strong>
            <small>{[item.file?.startsWith(item.project+"/") ? undefined : item.project,item.file,"L"+line].filter(Boolean).join(" · ")}</small>
            <code>{text}</code></span><Icon name="right"/>
        </Button>)}
      {results.hits.length>limit && <Button variant="link" onClick={()=>setLimit(limit+30)}>{msg("Ещё результаты")}</Button>}
    </div>}
  </section>;
}
