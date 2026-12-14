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
function diagram(path:Chain,selected:number,space:number,availableHeight:number,vertical:boolean) {
  const columns=vertical ? 1 : space>=780 ? 3 : space>=530 ? 2 : 1;
  const width=columns===1 ? Math.min(246,space-36) : Math.min(202,(space-36-(columns-1)*116)/columns);
  const height=columns===1 ? 72 : 76;
  const gapX=Math.min(140,(space-36-width)/Math.max(1,columns-1)-width);
  const dx=width+gapX;
  const gapY=columns===1 ? Math.max(38,Math.min(61,(availableHeight-3*height-20)/2)) : 61;
  const dy=height+gapY;
  const count=path.nodes.length;
  const rows=Math.ceil(count/columns);
  const handles=endpoints(width,height);
  const start=Math.max(0,Math.min(selected-18,count-40));
  const nodes:Node[]=[];
  const edges:Edge[]=[];
  for(let i=start;i<Math.min(start+40,count);i++) {
    const item=path.nodes[i];
    const row=Math.floor(i/columns);
    const column=row%2===0 ? i%columns : columns-1-i%columns;
    const marker=!i?"А":i===count-1?"Б":i+1;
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
      style:{stroke:color,strokeWidth:active?2.4:1.7,strokeDasharray:edge.inferred?"5 4":undefined},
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
  const scene=diagram(path,selected,Math.max(200,box.w),box.h,vertical);
  const {width,height,spanX,spanY,selected:{position:{x,y}}}=scene;
  const maxZoom=Math.max(1,Math.min(1.8,(box.w-22)/width,(box.h-22)/height));
  useEffect(()=>{
    if(!flow || !box.w || !box.h) return;
    const level=Math.min(maxZoom,flow.getZoom());
    const center=(pos:number,length:number,span:number,available:number)=>{
      const space=available/level;
      if(span+16<=space) return span/2;
      return Math.min(span+10-space/2,Math.max(space/2-10,pos+length/2));
    };
    void flow.setCenter(center(x,width,spanX,box.w),center(y,height,spanY,box.h),{zoom:level});
  },[flow,x,y,width,height,spanX,spanY,box,selected,path,maxZoom]);
  const locate=(level:number)=>flow?.setCenter(x+width/2,y+height/2,{zoom:level});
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
        minZoom={1} maxZoom={maxZoom} onMove={(_,v)=>setZoom(v.zoom)}
        onNodeClick={(_,node)=>select(node.id)} onEdgeClick={(_,edge)=>select(edge.id)}>
        <Background id="journey-dots" gap={19} size={1.05} color="var(--grid)"/>
      </ReactFlow>}
    </div>
    <div className="map-tools">
      {box.w>=530 && <IconButton name="turn" label="Вертикальная раскладка" aria-pressed={vertical} onClick={()=>setVertical(!vertical)}/>}
      <IconButton name="minus" label="Уменьшить путь" disabled={zoom<=1} onClick={()=>locate(Math.max(1,zoom-.2))}/>
      <Button aria-label="Вернуть масштаб пути" onClick={()=>locate(1)}>{Math.round(zoom*100)}%</Button>
      <IconButton name="plus" label="Увеличить путь" disabled={zoom>=maxZoom} onClick={()=>locate(Math.min(maxZoom,zoom+.2))}/>
      <span/><IconButton name="center" label="Найти выбранную точку" onClick={()=>locate(zoom)}/>
    </div>
  </div>;
}
