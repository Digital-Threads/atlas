import { useState } from "react";
import { createRoot } from "react-dom/client";
import { ReactFlow, Position, MarkerType, MiniMap, BaseEdge } from "@xyflow/react";
import "@xyflow/react/dist/style.css";

const {nodes,edges}=window.scene;
const cards=nodes.map(({id,label,x,y,width,height})=>({
  id,data:{label},position:{x,y},width,height,style:{fontSize:14},
  handles:[
    {type:"source",position:Position.Bottom,x:width/2,y:height,width:0,height:0},
    {type:"target",position:Position.Top,x:width/2,y:0,width:0,height:0},
  ],
  sourcePosition:Position.Bottom,targetPosition:Position.Top,
}));
function Lane({sourceX:x,sourceY:y,targetX:u,targetY:v,data,...p}) {
  const middle=(x+u)/2+data.offset;
  const path="M"+x+","+y+" Q"+((x+u)/2+data.offset*2)+","+(y+v)/2+" "+u+","+v;
  return <BaseEdge path={path} labelX={middle} labelY={(y+v)/2} label={p.label}
    markerEnd={p.markerEnd} labelStyle={p.labelStyle} style={p.style}/>;
}
const types={lane:Lane};
const lines=edges.map(({id,sources,targets,label,offset})=>({
  id,className:"lab-"+id,label,source:sources[0],target:targets[0],labelStyle:{fontSize:12},
  markerEnd:{type:MarkerType.ArrowClosed},type:offset?"lane":"default",data:{offset},
}));
function Map() {
  const [closed,collapse]=useState(false);
  const [selected,setSelected]=useState("");
  return <ReactFlow nodes={(closed?cards.slice(0,2):cards).map(n=>({...n,selected:selected===n.id}))}
    edges={(closed?lines.filter(e=>e.source==="n0"&&e.target==="n1"):lines).map(e=>({...e,selected:selected===e.id}))}
    edgeTypes={types} onNodeClick={(_,n)=>window.pick(n.id)} onEdgeClick={(_,e)=>window.pick(e.id)}
    onNodeMouseEnter={(_,n)=>window.hovered=n.id}
    onInit={flow=>{
      window.highlight=setSelected;
      window.fold=collapse;
      window.pan=(x,y,zoom)=>flow.setViewport({x,y,zoom});
      window.locate=()=>flow.getViewport();
      window.position=id=>{
        const el=document.querySelector(".lab-"+id+" path");
        const pt=el.getPointAtLength(el.getTotalLength()*.5);
        return new DOMPoint(pt.x,pt.y).matrixTransform(el.getScreenCTM()).toJSON();
      };
      window.count=()=>document.querySelectorAll(".react-flow__node").length;
    }}
    nodesDraggable={false} nodesConnectable={false} deleteKeyCode={null}>
    <MiniMap pannable zoomable/>
  </ReactFlow>;
}
createRoot(document.getElementById("map")).render(<Map/>);
