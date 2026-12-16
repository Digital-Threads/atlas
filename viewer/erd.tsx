import { msg } from "./i18n";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { Background, MarkerType, Position, ReactFlow, type Edge, type Node, type ReactFlowInstance } from "@xyflow/react";
import type { TableInfo, TableLink } from "../src/core/database";
import type { Item } from "../src/core/impact";
import { Button, IconButton } from "./ui";
import { Icon } from "./icon";
import { origin, qualified } from "./table-picker";

type Props={
  table:TableInfo; from:TableInfo; to?:TableInfo; link?:TableLink;
  focus:(t:TableInfo)=>void; fields:(t:TableInfo)=>void; select:()=>void; visit:(item:Item)=>void;
};

export function Erd({table,from,to,link,focus,fields,select,visit}:Props) {
  const scene=useRef<HTMLDivElement>(null);
  const [box,setBox]=useState({w:0,h:0});
  const [flow,setFlow]=useState<ReactFlowInstance>();
  const [zoom,setZoom]=useState(1);
  useEffect(()=>{
    const observer=new ResizeObserver(([{contentRect:r}])=>setBox({w:r.width,h:r.height}));
    observer.observe(scene.current!);
    return ()=>observer.disconnect();
  },[]);
  const vertical=!!to && box.w<590;
  const gap=vertical?52:Math.max(98,Math.min(164,box.w*.18));
  const width=Math.min(320,Math.max(190,vertical || !to ? box.w-36 : (box.w-gap-36)/2));
  const largeTargets=box.w<760 || matchMedia("(any-pointer:coarse)").matches;
  const rowHeight=largeTargets?44:38;
  const header=54,more=largeTargets?44:36;
  const room=vertical?(box.h-gap-20)/2:box.h-32;
  const capacity=Math.max(1,Math.min(8,Math.floor((room-header-more)/rowHeight)));
  const center=(level:number)=>{
    scene.current?.closest(".db-screen")?.scrollTo({top:0});
    void flow?.setCenter(0,0,{zoom:level});
  };
  useEffect(()=>{
    if(flow && box.w && box.h) void flow.setCenter(0,0,{zoom:1});
  },[flow,box,table,link]);
  const nodes:Node[]=[];
  const edges:Edge[]=[];
  for(const [i,t] of (to?[from,to]:[from]).entries()) {
    const out=i===0;
    const id=out?"left":"right";
    const chosen=t===table;
    const mapped=out?link?.source:link?.target;
    const marks=new Set(mapped);
    const foreign=new Set(t.links.filter(r=>r.from===t.item.id && r.kind==="fk").flatMap(r=>r.source));
    // Keep the columns of this particular constraint in view, even if the
    // table has hundreds of fields. The inspector always provides the full list.
    const rank=(name:string)=>marks.has(name)?mapped!.indexOf(name):marks.size;
    const rows=[...t.columns].sort((a,b)=>rank(a.name)-rank(b.name) ||
      Number(b.primary)-Number(a.primary)).slice(0,capacity);
    const hidden=t.columns.length-rows.length;
    const height=header+Math.max(1,rows.length)*rowHeight+(hidden?more:0);
    const x=vertical || !to ? -width/2 : out?-gap/2-width:gap/2;
    const y=vertical ? out?-gap/2-height:gap/2 : -height/2;
    const at=rows.findIndex(c=>marks.has(c.name));
    const count=rows.filter(c=>marks.has(c.name)).length;
    const port=at<0?header/2:header+(at+count/2)*rowHeight;
    const position=vertical?out?Position.Bottom:Position.Top:out?Position.Right:Position.Left;
    nodes.push({id,position:{x,y},width,height,sourcePosition:position,targetPosition:position,
      handles:[{type:out?"source":"target",position,width:0,height:0,x:vertical?width/2:out?width:0,y:vertical?out?height:0:port}],
      style:{"--port-y":port+"px",pointerEvents:"all"} as CSSProperties,
      className:"db-card"+(chosen?" db-active":""),focusable:false,selectable:false,
      data:{label:<div className="db-rows" style={{gridAutoRows:rowHeight}}>
        <Button className="db-title nodrag" onClick={()=>focus(t)} title={qualified(t)}
          aria-label={(chosen?(msg("Открыть таблицу")+" "):(msg("В центр ·")+" "))+qualified(t)}>
          <Icon name="read"/><span><small>{origin(t)}</small><strong>{t.name}</strong></span><Icon name={chosen?"file":"center"}/>
        </Button>
        {rows.map(c=>{
          const badge=c.primary?"PK":foreign.has(c.name)?"FK":c.unique?"UQ":"";
          return <Button key={c.item.id} onClick={()=>visit(c.item)} className={"db-field nodrag"+(marks.has(c.name)?" db-match":"")}
            title={[c.name,c.type].filter(Boolean).join(" · ")}>
            <b>{badge}</b><span>{c.name}</span><small>{c.type??"—"}</small></Button>;
        })}
        {!rows.length && <small className="db-no-fields">{msg("Поля не описаны")}</small>}
        {!!hidden && <Button variant="link" className="nodrag db-more" style={{height:more}} title={qualified(t)} onClick={()=>fields(t)}>{msg("Все поля ·")+" "}{t.columns.length}<span>{t.name}</span></Button>}
      </div>},
    });
  }
  if(link && to) {
    const exact=link.kind==="fk";
    const color=exact?"var(--accent)":"var(--inference)";
    const label=exact?(link.source.length>1?"FK ×"+link.source.length:"FK"):link.kind==="association"?"ORM":msg("Связь ?");
    edges.push({id:"key",source:"left",target:"right",type:"smoothstep",interactionWidth:28,label,
      ariaLabel:label+" · "+qualified(from)+" → "+qualified(to),selectable:false,
      labelStyle:{fontSize:13,fontWeight:600,fill:color},labelBgStyle:{fill:"var(--canvas)"},labelBgPadding:[6,3],
      markerEnd:{type:MarkerType.ArrowClosed,color,width:15,height:15},
      style:{stroke:color,strokeWidth:2,strokeDasharray:exact?undefined:"5 4"}});
  }
  return <div className="db-graph">
    <div className="db-scene" ref={scene} onKeyDownCapture={e=>{
      if((e.key==="Enter" || e.key===" ") && (e.target as Element).closest(".react-flow__edge")) {
        e.preventDefault();select();
      }
    }}>
      {box.w>0 && <ReactFlow id="database" nodes={nodes} edges={edges} defaultViewport={{x:box.w/2,y:box.h/2,zoom:1}} onInit={setFlow}
        nodesConnectable={false} nodesDraggable={false} deleteKeyCode={null} minZoom={.1} maxZoom={1.8}
        onMove={(_,v)=>setZoom(v.zoom)} onEdgeClick={select}>
        <Background id="db-grid" gap={18} size={1.1} color="var(--grid)"/>
      </ReactFlow>}
    </div>
    <div className="map-tools">
      <IconButton name="minus" label={msg("Уменьшить схему")} disabled={zoom<=.1} onClick={()=>center(Math.max(.1,zoom-.2))}/>
      <Button aria-label={msg("Вернуть масштаб схемы")} onClick={()=>center(1)}>{Math.round(zoom*100)}%</Button>
      <IconButton name="plus" label={msg("Увеличить схему")} disabled={zoom>=1.8} onClick={()=>center(Math.min(1.8,zoom+.2))}/>
      <span/><IconButton name="center" label={msg("Вся связь")} onClick={()=>center(1)}/>
    </div>
  </div>;
}
