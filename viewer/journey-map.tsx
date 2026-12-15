import { msg } from "./i18n";
import { Icon } from "./icon";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Background, Handle, MarkerType, Position, ReactFlow, type Edge, type Node, type ReactFlowInstance } from "@xyflow/react";
import type { Item, Relation } from "../src/core/impact";
import type { PathResult } from "../src/core/navigation";
import { kinds, relations } from "./labels";
import { Button, IconButton } from "./ui";

export type Chain = PathResult<Item,Relation>;

function endpoints(width:number,height:number) {
  return [Position.Left,Position.Right,Position.Top,Position.Bottom].flatMap(position=>
    (["source","target"] as const).map(type=>({
      type,id:type+position,position,width:0,height:0,
      x:position===Position.Left ? 0 : position===Position.Right ? width : width/2,
      y:position===Position.Top ? 0 : position===Position.Bottom ? height : height/2,
    })));
}

function JourneyCard({data}:{data:Record<string,unknown>}) {
  return <>{data.label as ReactNode}
    {endpoints(0,0).map(h=><Handle key={h.id} type={h.type} id={h.id} position={h.position} isConnectable={false}/>)}
  </>;
}
const nodeTypes={journey:JourneyCard};

// One card per occurrence, including a return to the same node in a trace.
// Folding the line into alternating rows keeps short paths readable at 100%.
function diagram(path:Chain,selected:number,space:number,availableHeight:number,vertical:boolean,all:boolean) {
  const columns=vertical ? 1 : space>=780 ? 3 : space>=530 ? 2 : 1;
  const width=columns===1 ? Math.min(246,space-36) : Math.min(space>=1100?264:202,(space-36-(columns-1)*116)/columns);
  const height=columns===1 ? 72 : space>=1100?88:76;
  const gapX=Math.min(140,(space-36-width)/Math.max(1,columns-1)-width);
  const dx=width+gapX;
  const gapY=columns===1 ? Math.max(38,Math.min(61,(availableHeight-3*height-20)/2)) : 61;
  const dy=height+gapY;
  const count=path.nodes.length;
  const rows=Math.ceil(count/columns);
  const handles=endpoints(width,height);
  const start=all ? 0 : Math.max(0,Math.min(selected-18,count-40));
  const nodes:Node[]=[];
  const edges:Edge[]=[];
  for(let i=start;i<(all ? count : Math.min(start+40,count));i++) {
    const item=path.nodes[i];
    const row=Math.floor(i/columns);
    const column=row%2===0 ? i%columns : columns-1-i%columns;
    const marker=!i?msg("А"):i===count-1?msg("Б"):i+1;
    const active=i===selected;
    const kind=kinds[item.type] ?? item.type;
    const label=kind+(item.project ? " · "+item.project : "");
    nodes.push({
      id:String(i),type:"journey",position:{x:column*dx,y:row*dy},width,height,handles,selected:active,
      ariaLabel:[marker,label,item.label].join(" · "),
      className:"react-flow__node-default "+(!i ? "journey-start" : i===count-1 ? "journey-end" : "")+(path.edges[i-1]?.inferred?" guess":""),
      data:{label:<div className="journey-node" title={item.label}>
        <div><b>{marker}</b><span>{label}</span></div><strong>{item.label}</strong>
      </div>},
    });
    if(i===start) continue;
    const edge=path.edges[i-1];
    const reversed=path.reversed[i-1];
    const turn=i%columns===0;
    const exit=turn ? Position.Bottom : row%2===0 ? Position.Right : Position.Left;
    const enter=turn ? Position.Top : row%2===0 ? Position.Left : Position.Right;
    const text=relations[edge.type] ?? edge.type;
    const color=edge.inferred ? "var(--inference)" : active ? "var(--accent)" : "var(--edge-text)";
    edges.push({
      id:"hop-"+i,source:String(reversed?i:i-1),target:String(reversed?i-1:i),
      sourceHandle:"source"+(reversed?enter:exit),targetHandle:"target"+(reversed?exit:enter),
      type:"straight", className:active?"chosen":"",interactionWidth:24,
      label:text+(edge.inferred?"?":""),
      ariaLabel:[text,path.nodes[reversed?i:i-1].label,"→",path.nodes[reversed?i-1:i].label].join(" "),
      labelStyle:{fontSize:12,fontWeight:600,fill:color},
      labelBgStyle:{fill:"var(--canvas)"},labelBgPadding:[4,2],
      style:{stroke:color,strokeWidth:active?2.4:1.7,strokeDasharray:reversed?"6 5":undefined},
      markerEnd:{type:MarkerType.ArrowClosed,color,width:14,height:14},
    });
  }
  return {nodes,edges,selected:nodes[selected-start],width,height,spanX:(Math.min(columns,count)-1)*dx+width,spanY:(rows-1)*dy+height};
}

export function JourneyMap({path,selected,pick}:{path:Chain;selected:number;pick:(i:number)=>void}) {
  const canvas=useRef<HTMLDivElement>(null);
  const [box,setBox]=useState({w:0,h:0});
  const [flow,setFlow]=useState<ReactFlowInstance>();
  const [zoom,setZoom]=useState(1);
  const [vertical,setVertical]=useState(false);
  useEffect(()=>{
    const observer=new ResizeObserver(([{contentRect:r}])=>setBox({w:r.width,h:r.height}));
    observer.observe(canvas.current!);
    return ()=>observer.disconnect();
  },[]);
  const [overview,setOverview]=useState(false);
  const manual=useRef(false);
  const scene=diagram(path,selected,Math.max(200,box.w),box.h,vertical,overview);
  const {width,height,spanX,spanY,selected:{position:{x,y}}}=scene;
  const fit=Math.max(.001,Math.min(1,(box.w-24)/spanX,(box.h-24)/spanY));
  const minZoom=Math.min(.1,fit);
  const maxZoom=Math.max(1,Math.min(1.8,(box.w-22)/width,(box.h-22)/height));
  useEffect(()=>{
    if(!flow || !box.w || !box.h) return;
    if (overview || (!manual.current && fit>=.74)) {
      void flow.setViewport({x:(box.w-spanX*fit)/2,y:(box.h-spanY*fit)/2,zoom:fit});
      return;
    }
    const level=manual.current ? Math.min(maxZoom,flow.getZoom()) : 1;
    const center=(pos:number,length:number,span:number,available:number)=>{
      const space=available/level;
      if(span+16<=space) return span/2;
      return Math.min(span+10-space/2,Math.max(space/2-10,pos+length/2));
    };
    void flow.setViewport({x:box.w/2-level*center(x,width,spanX,box.w),
      y:box.h/2-level*center(y,height,spanY,box.h),zoom:level});
  },[flow,x,y,width,height,spanX,spanY,box,selected,path,maxZoom,overview,fit]);
  const locate=(level:number)=>{
    manual.current=true;
    setOverview(false);
    void flow?.setCenter(
    spanX*level+16<=box.w ? spanX/2 : x+width/2,
    spanY*level+16<=box.h ? spanY/2 : y+height/2,{zoom:level});
  };
  function select(id:string) {
    const index=Number(id.replace("hop-",""));
    if(path.nodes[index]) pick(index);
  }
  return <div className="journey-chart">
    <div className="journey-scene" ref={canvas} onKeyDownCapture={e=>{
      const id=(e.target as Element).closest("[data-id]")?.getAttribute("data-id");
      if(!id || !["Enter"," "].includes(e.key)) return;
      e.preventDefault();
      select(id);
    }}>
      {box.w>0 && <ReactFlow id="journey" nodeTypes={nodeTypes} nodes={scene.nodes} edges={scene.edges} onInit={setFlow}
        nodesDraggable={false} nodesConnectable={false} deleteKeyCode={null} autoPanOnNodeFocus={false}
        minZoom={minZoom} maxZoom={maxZoom} onMoveStart={e=>{if(e){manual.current=true;setOverview(false);}}} onMove={(_,v)=>setZoom(v.zoom)}
        onNodeClick={(_,node)=>select(node.id)} onEdgeClick={(_,edge)=>select(edge.id)}>
        <Background id="journey-dots" gap={19} size={1.05} color="var(--grid)"/>
      </ReactFlow>}
    </div>
    <div className="map-tools">
      {box.w>=530 && <IconButton name="turn" label={msg("Вертикальная раскладка")} aria-pressed={vertical} onClick={()=>setVertical(!vertical)}/>}
      <IconButton name="minus" label={msg("Уменьшить путь")} disabled={zoom<=minZoom} onClick={()=>locate(Math.max(minZoom,zoom-.2))}/>
      <Button aria-label={msg("Вернуть масштаб пути")} onClick={()=>locate(1)}>{Math.round(zoom*100)}%</Button>
      <IconButton name="plus" label={msg("Увеличить путь")} disabled={zoom>=maxZoom} onClick={()=>locate(Math.min(maxZoom,zoom+.2))}/>
      <span/><Button title={msg("Вписать путь")} aria-label={msg("Вписать путь")} aria-pressed={overview} onClick={()=>setOverview(true)}>
        <Icon name="fit"/><span className="journey-fit-label">{msg("Весь путь")}</span></Button>
      <IconButton name="center" label={msg("Найти выбранную точку")} onClick={()=>locate(zoom)}/>
    </div>
  </div>;
}
