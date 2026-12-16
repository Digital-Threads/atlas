"use client";

import { useRef, useState } from "react";

const icons = {
  github: "M9 22v-3c-4 .9-4-2-6-2m12 5v-3.8c0-1-.3-1.6-.8-2.1 3-.4 6.3-1.5 6.3-6.2a5 5 0 0 0-1.5-3.6 4.6 4.6 0 0 0-.2-4S17.5 2 15 3.6a14 14 0 0 0-6 0C6.5 2 5.2 2.3 5.2 2.3a4.6 4.6 0 0 0-.2 4 5 5 0 0 0-1.5 3.6c0 4.7 3.3 5.8 6.3 6.2-.5.5-.8 1.1-.8 2.1V22",
  down: "M12 4v16m-7-7 7 7 7-7",
  out: "M5 19 19 5M6 5h13v13",
  terminal: "m4 5 7 7-7 7m9-1h7",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3",
  code: "m7 6-6 6 6 6m10-12 6 6-6 6M14 3l-4 18",
  layers: "M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5",
  world: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c-6 6-6 14 0 20 6-6 6-14 0-20",
  key: "M3 7h4m6 0h8M3 17h8m6 0h4M7 7a3 3 0 1 0 6 0 3 3 0 1 0-6 0m4 10a3 3 0 1 0 6 0 3 3 0 1 0-6 0",
  database: "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0m0 0v12a8 3 0 1 0 16 0V6M4 12a8 3 0 1 0 16 0",
  prev:"m15 6-6 6 6 6", next:"m9 6 6 6-6 6", tick:"m4 12 5 5 11-11",
  copy:"M9 9h12v12H9zM15 5V3H3v12h2", file:"M6 2h8l5 5v15H6zM14 2v6h5M9 13h7M9 17h5",
  flow:"M4 4h5v5H4zM15 15h5v5h-5zM6.5 9v6a2.5 2.5 0 0 0 2.5 2.5h6M15 4h5v5h-5zM9 6.5h6",
};

export function Icon({ name }: { name: keyof typeof icons }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>;
}

const kinds = {
  handler: ["Controller", "code"], call: ["Service", "layers"],
  external: ["HTTP request", "world"], config: ["Environment", "key"],
  write: ["Database write", "database"], read: ["Database read", "database"],
} as const;

type Step = { step:number; kind:keyof typeof kinds; label:string; line:number; first:number; file:string; code:string; inferred:boolean };
export type Example = { id:string; verb:string; path:string; nodes:Step[] };

function Source({node}:{node:Step}) {
  return <div className="source">
    <div className="file"><Icon name="file" />{node.file}<b>L{node.line}</b></div>
    <pre tabIndex={0} aria-label="Source excerpt">{node.code.split("\n").map((line,i) => {
      const number = node.first + i;
      return <code key={number} aria-current={node.line === number ? "true" : undefined}>
        <span className="number" aria-hidden="true">{number}</span><span>
        {line.split(/("[^"]*"|@\w+|\b(?:return|async|await|const|this)\b)/).map((part,j) =>
          <span key={j} className={j % 2 ? part.startsWith('"') ? "literal" : "keyword" : ""}>{part}</span>)}</span>
      </code>;
    })}</pre>
  </div>;
}

export function Demo({ examples }: { examples:Example[] }) {
  const [route,setRoute] = useState(0);
  const [step,setStep] = useState(1);
  const {id,verb,path,nodes} = examples[route];
  const node = nodes[step];
  const full = "./demo/flow.html#" + new URLSearchParams({route:id,step:String(node.step),edge:"1"});
  return <section className="example wrap" aria-label="Interactive request demo" id="demo" tabIndex={-1}>
    <div className="bar">
      <strong><Icon name="flow" />Request path</strong>
      <div className="switch" role="group" aria-label="Request">
        {examples.map((item,i)=><button key={item.id} aria-pressed={route===i} onClick={()=>{setRoute(i);setStep(1);}}>{item.verb}</button>)}
      </div>
      <code>{path}</code>
      <a href={full}>Full viewer <Icon name="out" /></a>
    </div>
    <div className="scene" aria-label={verb + " " + path} role="group">
      <svg className="wires" viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">
        {nodes.slice(1).map((item,i)=>{
          const y=nodes.length===3||i===0 ? 150 : 150+(i-2)*94;
          const d=i===0 ? "M165 150H475" : `M475 150H632C684 150 646 ${y} 706 ${y}H830`;
          return <path key={item.label} d={d} className={i===0 ? step>0 ? "on" : "" : i+1===step ? "on" : ""} />;
        })}
      </svg>
      {nodes.map((item,i)=>{
        const [type,icon]=kinds[item.kind];
        return <button key={item.label} className="node" data-kind={item.kind} aria-pressed={i===step} onClick={()=>setStep(i)}>
          <span className="symbol"><Icon name={icon} /></span>
          <span className="label"><small>{type}</small><b>{item.label}</b></span>
          <span className="selected"><Icon name="tick" /></span>
        </button>;
      })}
    </div>
    <div className="detail">
      <div className="summary">
        <div role="status" aria-atomic="true">
          <span>{step+1} / {nodes.length} · {kinds[node.kind][0]}</span>
          <h3>{node.label}</h3>
          <small>{node.inferred ? "Inferred from Prisma" : "Source"} · {node.file.split("/").pop()}:{node.line}</small>
        </div>
        <div className="arrows">
          <button aria-label="Previous step" disabled={!step} onClick={()=>setStep(step-1)}><Icon name="prev" /></button>
          <button aria-label="Next step" disabled={step===nodes.length-1} onClick={()=>setStep(step+1)}><Icon name="next" /></button>
        </div>
      </div>
      <Source node={node} />
    </div>
  </section>;
}

function Command({title,text}:{title:string;text:string}) {
  const code = useRef<HTMLElement>(null);
  const [status,setStatus]=useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Copied");
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code.current!);
      document.getSelection()?.removeAllRanges();
      document.getSelection()?.addRange(range);
      setStatus("Text selected. Use Copy on your device.");
    }
  }
  return <div className="command">
    <div><strong>{title}</strong>
      <button type="button" onClick={copy} aria-label={"Copy " + title}><Icon name={status==="Copied"?"tick":"copy"} />Copy</button>
    </div>
    <code ref={code} tabIndex={0}>{text}</code>
    <small role="status">{status}</small>
  </div>;
}

export function QuickStart() {
  const [own,setOwn]=useState(false);
  const path=own ? '"../my-nest-app"' : "tests/fixtures/nest-app";
  return <div className="commands">
    <div className="switch" role="group" aria-label="Scan target">
      <button aria-pressed={!own} onClick={()=>setOwn(false)}>Sample app</button>
      <button aria-pressed={own} onClick={()=>setOwn(true)}>Your project</button>
    </div>
    {own && <p>Replace <code>../my-nest-app</code> with the path to your project.</p>}
    <Command title="Install & build" text={"npm ci\nnpm run build:cli"} />
    <Command key={path} title="Scan & serve" text={`node dist/cli/index.js scan --path ${path}\nnode dist/cli/index.js serve --path ${path}`} />
  </div>;
}
