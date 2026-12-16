import { msg } from "./i18n";
import { CallList,ProjectMap } from "./project-map";
import { Graphic, focusPanel } from "./graphic";
import { useEffect, useMemo, useRef, useState } from "react";
import { Background, MarkerType, MiniMap, Position, ReactFlow, type Edge, type Node, type ReactFlowInstance, type Viewport } from "@xyflow/react";
import type { CatalogIndex, Item } from "../src/core/impact";
import type { WorkspaceLink } from "../src/core/types";
import type { RequestIndex } from "../src/core/request-flow";
import type { Page, Move } from "./catalog";
import { Icon } from "./icon";
import { Button, IconButton, Select } from "./ui";
import { kinds } from "./labels";
import { LinkFacts } from "./link-facts";
import { callSite, serviceTitle, groupsOf, neighborhood, objectLinks, serviceLinks, type Connection } from "./topology";
import "./architecture.css";

interface Props {
  index: RequestIndex;
  catalog: CatalogIndex;
  page: Page;
  move: Move;
  visit: (item:Item, line?:number, via?:WorkspaceLink)=>void;
  choose: (route:string, step:number)=>void;
}

export function ArchitectureMap(props:Props) {
  const {page,index,catalog,move} = props;
  const workspace = !page.root && index.workspace;
  const focus = useMemo(() => {
    if (workspace) {
      const origin = workspace.links.find(l => l.id === page.pick)?.source ??
        workspace.links.find(l => l.protocol==="grpc")?.source ?? workspace.links[0]?.source;
      return page.project ?? origin ?? workspace.projects[0]?.id;
    }
    return page.root ?? index.routes.find(r => r.label.startsWith("POST "))?.id ??
      index.routes[0]?.id ?? catalog.nodes.keys().next().value;
  },[workspace,index,catalog,page.root,page.pick,page.project]);
  const project = workspace && workspace.projects.find(p => p.id === focus);
  const item = !workspace && focus ? catalog.nodes.get(focus) : undefined;
  const links = useMemo(() => !focus ? [] : workspace ? serviceLinks(workspace,focus) : objectLinks(catalog,focus),
    [catalog,workspace,focus]);
  if(workspace && page.mode==="calls")return <CallList {...{workspace,page,move}}/>;
  if(workspace && !page.pick && page.mode!=="links" &&
    (page.mode==="projects" || workspace.discovered!==undefined || !workspace.links.some(l=>l.status==="linked"))) {
    return <ProjectMap ws={workspace} {...{index,catalog,page,move,choose:props.choose}}/>;
  }
  if (!focus || (!project && !item)) return <div className="lib-empty">{msg("Объект отсутствует в этом снимке.")}<Button variant="link" onClick={() => move({tab:"home"})}>{msg("К обзору")}</Button></div>;
  return <MapView key={focus} {...props} links={links} item={item} focus={focus}
    caption={item ? kinds[item.type] ?? item.type : project && project.available ? (project.applications.length>1 ? msg("Проект") : msg("Сервис")) : msg("Недоступен")}/>;
}

function Measure({box,resize}:{box:{current:HTMLDivElement|null};resize:(size:{w:number;h:number})=>void}) {
  useEffect(()=>{
    const observer=new ResizeObserver(([{contentRect:r}])=>resize({w:r.width,h:r.height}));
    observer.observe(box.current!);
    return ()=>observer.disconnect();
  },[box,resize]);
  return null;
}

function MapView({ links, item, focus, caption, index, catalog, move, choose, visit, page }:
  Props & {links:Connection[]; item?:Item; focus:string; caption:string}) {
  const ws = index.workspace;
  const title = item?.label ?? focus;
  const groups = useMemo(() => groupsOf(links),[links]);
  const chosen = page.pick === "center" ? undefined : links.find(l => l.id === page.pick) ??
    links.find(l => l.link?.protocol === "grpc") ?? links[0];
  const selectedGroup = chosen && groups.get(chosen.group)!;
  const expanded = chosen && page.group === chosen.group;
  const [hover,setHover] = useState<string>();
  const [limit, setLimit] = useState(24);
  const [zoom,setZoom] = useState(1);
  const [flow,setFlow] = useState<ReactFlowInstance>();
  const [size,setSize] = useState({w:0,h:0});
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const vertical = size.w < 710;
  const capacity = vertical ? Math.max(1,Math.floor((size.w-10)/160)) : Math.max(1,Math.min(6,Math.floor((size.h-10)/85)));
  const {visible,total,firstHidden} = neighborhood(groups,page.group,chosen,capacity);
  const busiest = Math.max(1,...[true,false].map(dir=>visible.filter(v=>v.incoming===dir).length));
  const maxPeers = Math.max(...[true,false].map(dir=>links.filter(l=>l.incoming===dir).length));
  const compact = !vertical && size.h < Math.min(maxPeers,capacity) * 108;
  const width = vertical ? Math.min(175,size.w/capacity-18) : Math.min(185,(size.w-262)/3);
  const height = vertical ? 66 : compact ? 66 : 82;
  const dx = vertical ? width + 14 : Math.min(320,(size.w-width-42)/2);
  const dy = vertical ? Math.max(100,Math.min(150,(size.h-height-34)/2)) : Math.min(116, Math.max(84,(size.h-height-36)/Math.max(1,busiest-1)));
  const oneSide=visible.length>0 && visible.every(v=>v.incoming===visible[0].incoming);
  const shiftY=vertical && oneSide ? (visible[0].incoming ? dy/2 : -dy/2) : 0;
  const origin = item && page.from ? catalog.nodes.get(page.from) : undefined;
  const home = {tab:"map",mode:"links",root:item?.id,project:item ? undefined : focus,from:origin?.id};
  function pick(link?:Connection) {
    move({...home,group:page.group,pick:link?.id ?? "center"});
  }
  function remember(view:Viewport) {
    if (new URLSearchParams(location.hash.slice(1)).get("tab") !== "map") return;
    const camera = {focus, view, w:size.w, h:size.h};
    window.history.replaceState({...window.history.state,camera}, "");
  }
  useEffect(() => {
    if (!flow || !size.w) return;
    const camera = window.history.state?.camera;
    if (camera?.focus===focus && camera.w===size.w && camera.h===size.h) void flow.setViewport(camera.view);
    else void flow.setCenter(0,0,{zoom:flow.getZoom()});
  },[flow,size,focus,page]);
  useEffect(() => {
    if (panel.current) {
      panel.current.scrollTop=0;
      const container=panel.current.parentElement;
      if (container) container.scrollTop=0;
    }
  },[chosen,expanded,origin]);
  const handles:Node["handles"] = vertical ? [
    {type:"source",position:Position.Bottom,x:width/2,y:height,width:0,height:0},
    {type:"target",position:Position.Top,x:width/2,y:-3,width:0,height:0},
  ] : [
    {type:"source",position:Position.Right,x:width,y:height/2,width:0,height:0},
    {type:"target",position:Position.Left,x:-3,y:height/2,width:0,height:0},
  ];
  const shared = {width,height,handles,sourcePosition:vertical ? Position.Bottom : Position.Right,
    targetPosition:vertical ? Position.Top : Position.Left};
  const nodes:Node[]=[{
    ...shared,id:"center",position:{x:-width/2,y:shiftY-height/2},className:"atlas-core",selected:!chosen,
    ariaLabel:(msg("В центре ·")+" ")+title,
    data:{label:<div className="topo-node" title={title}>
      <div><Icon name={item ? "call" : "center"} size={16}/>{caption}</div><strong>{title}</strong>
    </div>},
  }];
  const edges:Edge[]=[];
  const picks = new Map<string,Connection>();
  visible.forEach((v,i) => {
    const active = !!chosen && v.group.includes(chosen);
    const first = v.group[0];
    const id = "peer-"+i;
    const edge = "wire-"+i;
    const sign = v.incoming ? -1 : 1;
    const hovered = hover===id || hover===edge || hover==="center";
    const color = v.uncertain ? "var(--inference)" : active || hovered ? "var(--accent)" : "var(--edge)";
    const direction = v.incoming ? msg("Входящая") : msg("Исходящая");
    const state=first.link?.protocol==="http" ?
      first.link.status==="linked" ? msg("Есть обработчик") : first.link.status==="external" ? msg("Внешний API") :
      first.link.collection ? msg("Регистрация") : first.link.addressPath ? msg("Сверить путь") :
      first.link.reason==="dynamic_path" ? msg("Путь в коде") : msg("Проверить") : undefined;
    const label = [direction,v.title,state,v.caption,v.group.length>1 ? v.group.length : ""].filter(Boolean).join(" ");
    picks.set(id,first);
    picks.set(edge,first);
    const position = {x:(vertical ? v.slot : sign)*dx-width/2,y:shiftY+(vertical ? sign : v.slot)*dy-height/2};
    nodes.push({...shared,id,position,selected:active,className:v.uncertain ? "guess" : "",
      ariaLabel:label,data:{label:<div className="topo-node" title={label}>
        <div><Icon name={v.uncertain ? "external" : first.link?.channel ? "publish" : "handler"} size={16}/>
          <span>{state ?? v.caption}</span>{v.group.length>1 && <b>{v.group.length}</b>}</div><strong>{v.title}</strong>
      </div>}});
    edges.push({id:edge,source:v.incoming?id:"center",target:v.incoming?"center":id,interactionWidth:24,
      ariaLabel:v.label+" · "+label,label:v.label.length<14 ? v.label : "→",className:active?"chosen":"",
      labelStyle:{fill:active || v.uncertain ? color : "var(--edge-text)",fontWeight:600,fontSize:12},
      labelBgStyle:{fill:"var(--canvas)"},labelBgPadding:[4,2],
      style:{stroke:color,strokeWidth:active||hovered?2.4:1.7,strokeDasharray:v.uncertain?"5 5":undefined},
      markerEnd:{type:MarkerType.ArrowClosed,color,width:15,height:15}});
  });
  const selected = nodes.find(n=>n.selected) ?? nodes[0];
  function locate(level:number, target=selected) {
    if (!flow) return;
    const view = { x:size.w/2 - (target.position.x + width/2)*level,
      y:size.h/2 - (target.position.y + height/2)*level, zoom:level };
    remember(view);
    void flow.setViewport(view);
  }
  const peer = chosen?.item;
  const endpoint = peer ?? item;
  const otherProject=chosen?.link && (chosen.incoming ? chosen.link.source : chosen.link.destination);
  const destination = otherProject && otherProject!==focus && chosen?.link?.status !== "external" &&
    ws?.projects.find(p=>p.id===otherProject);
  const source = chosen?.edge?.from ?? chosen?.link?.caller ?? item?.id;
  const target = chosen?.edge?.to ?? chosen?.link?.handler ?? chosen?.link?.channel?.id;
  const route = item && index.routes.find(r=>r.id===item.id);
  return <div className="topology">
    <div className="topo-main" data-single-side={oneSide}>
      <div className="topo-heading">
        {item ? <Button variant="link" onClick={()=>visit(item)}><Icon name="file"/><span>{title}</span></Button> :
          <Select label={msg("Сервис в центре")} value={focus} onChange={e=>move({tab:"map",mode:"links",project:e.target.value})}>
            {ws?.projects.map(p=><option key={p.id} value={p.id}>{p.id}{p.available?"":(" "+msg("· недоступен"))}</option>)}
          </Select>}
        {item && ws && <Button variant="outline" onClick={()=>move({tab:"map",project:item.project})}>{msg("Сервисы")}</Button>}
        {route && <Button variant="outline" onClick={()=>choose(route.id,0)}><Icon name="play"/>{msg("Открыть путь")}</Button>}
        {firstHidden ? <Button variant="link" className="topo-more" onClick={()=>pick(firstHidden)}>{msg("Ещё")+" "}{total-visible.length}<Icon name="right"/></Button>
          : <span>{msg("Связей")+" "}{links.length}</span>}
      </div>
      <Graphic label={msg("К связям на карте")} onRead={()=>focusPanel(panel.current)}>
      <Measure box={box} resize={setSize}/>
      <div className="topo-chart" ref={box}
        onFocusCapture={e=>setHover((e.target as Element).closest("[data-id]")?.getAttribute("data-id") ?? undefined)}
        onBlurCapture={()=>setHover(undefined)} onKeyDownCapture={e=>{
        if (!["Enter"," "].includes(e.key)) return;
        const id=(e.target as Element).closest("[data-id]")?.getAttribute("data-id");
        if (!id) return;
        e.preventDefault();
        pick(picks.get(id));
      }}>
        {size.w>0 && <ReactFlow id="topology" nodes={nodes} edges={edges} onInit={setFlow}
          nodesConnectable={false} nodesDraggable={false} deleteKeyCode={null} autoPanOnNodeFocus={false}
          minZoom={.1} maxZoom={1.8} onMove={(_,v)=>setZoom(v.zoom)}
          onNodeMouseEnter={(_,node)=>setHover(node.id)} onNodeMouseLeave={()=>setHover(undefined)}
          onMoveEnd={(event,v)=>{if(event) remember(v);}}
          onNodeClick={(_,node)=>pick(picks.get(node.id))} onEdgeClick={(_,edge)=>pick(picks.get(edge.id))}>
          <Background id="topo-dots" gap={20} size={1.1} color="var(--grid)"/>
          {!vertical && (zoom>1 || visible.length>4) && <MiniMap pannable zoomable position="top-left"
            bgColor="var(--surface)" maskColor="var(--mini-mask)" ariaLabel={msg("Мини-карта связей")}
            nodeColor={n=>n.selected?"var(--accent)":"var(--mini-node)"} style={{width:104,height:64}}/>}
        </ReactFlow>}
      </div>
      <div className="map-tools">
        <IconButton name="minus" label={msg("Уменьшить карту")} disabled={zoom<=.1} onClick={()=>locate(Math.max(.1,zoom-.2),nodes[0])}/>
        <Button aria-label={msg("Вернуть центр")} onClick={()=>locate(1,nodes[0])}>{Math.round(zoom*100)}%</Button>
        <IconButton name="plus" label={msg("Увеличить карту")} disabled={zoom>=1.8} onClick={()=>locate(Math.min(1.8,zoom+.2),nodes[0])}/>
        <span/><IconButton name="center" label={msg("Найти выбранный объект")} onClick={()=>locate(zoom)}/>
      </div>
      </Graphic>
    </div>
    <div className="topo-panel" tabIndex={-1} ref={panel} role="region" aria-label={msg("Связи на карте")}>
      <div className="topo-context" aria-live="polite">
        <div>{chosen ? <><span className="lib-type">{chosen.kind}</span>
          {chosen.link?.applications ? (msg("В проекте")+" ")+chosen.link.source :
            chosen.incoming ? msg("Входящая связь") : msg("Исходящая связь")}</> : caption}</div>
        <h2>{chosen?.link ? serviceTitle(chosen.link) :
          chosen ? (chosen.incoming ? chosen.peer+" → "+title : title+" → "+chosen.peer) : title}</h2>
        {chosen?.link?.addressConflict && <div className="topo-mismatch">
          <Icon name="warn" size={16}/><span>{msg("Пути не совпадают")} · {msg("Код добавляет")} <code>{chosen.link.addressPath?.suffix}</code></span>
        </div>}
      </div>
      {origin && endpoint && <div className="topo-points" role="status">
        <div><b>{msg("А")}</b><span>{origin.label}</span>
          <IconButton name="close" label={msg("Отменить выбор начала")} onClick={()=>move({...page,from:undefined})}/></div>
        <div><b>{msg("Б")}</b><span>{endpoint.label}</span></div>
        <small>{msg("Выберите цель на карте или перенесите соседний объект в центр.")}</small>
      </div>}
      <div className="topo-actions">
        {ws && <Button variant="outline" onClick={()=>move({tab:"map",mode:"projects"})}>
          <Icon name="grid"/>{msg("Все проекты ·")+" "}{ws.projects.length}</Button>}
        {chosen && selectedGroup && selectedGroup.length>1 &&
          <Button variant="outline" aria-expanded={!!expanded} onClick={()=>move({...home,pick:chosen.id,group:expanded?undefined:chosen.group})}>
            <Icon name={expanded?"minus":"plus"}/>{expanded?msg("Свернуть"):msg("Раскрыть")} · {selectedGroup.length}</Button>}
        {chosen && (destination || peer) && <Button variant="outline" onClick={()=>move({tab:"map",mode:"links",root:peer?.id,from:origin?.id,project:destination?destination.id:undefined,pick:destination ? chosen.id : undefined})}>
          <Icon name="center"/>{msg("В центр")}</Button>}
        {endpoint && (origin ?
          <Button variant="primary" onClick={()=>move({tab:"path",from:origin.id,to:endpoint.id})}>
            <Icon name="path"/>{msg("Построить путь")}</Button> :
          <Button variant="outline" onClick={()=>move({...page,from:endpoint.id})}>
            <Icon name="path"/>{msg("Начать здесь")}</Button>)}
        {!origin && source && (target || !item) && <Button variant="outline" onClick={()=>move({tab:"path",from:source,to:target},false,
          chosen?.link ? {back:"К связи",title:serviceTitle(chosen.link)} : undefined)}>
          <Icon name="path"/>{target?msg("Между точками"):msg("Путь отсюда")}</Button>}
        {!chosen && !item && <Button variant="link" onClick={()=>move({tab:"home",project:focus})}>{msg("Обзор проекта")}</Button>}
      </div>
      {chosen?.link && <LinkFacts detail={chosen.link} {...{catalog,visit,choose}}/>}
      {item && <div className="topo-object">
        {chosen?.uncertain && <p>{msg("Предположение по коду или конфигурации")}</p>}
        {chosen?.edge?.detail && <p>{chosen.edge.detail}</p>}
        {[item,...(peer?[peer]:[])].map((target,i)=>{
          const line=target.id===chosen?.edge?.from && chosen.edge.lines?.[0] || target.line;
          return <Button key={i} variant="link" onClick={()=>visit(target,line)}><Icon name="file"/>
            {target.file ?? target.label}{line && " · L"+line}</Button>;
        })}
      </div>}
      {!links.length && <p className="lib-empty">{item?msg("У объекта нет связей в снимке."):msg("Переходов между сервисами не найдено. Проверьте привязки клиентов и доступность проектов в обзоре.")}</p>}
      {!!links.length && <div className="topo-list"><h3>{msg("Все связи")+" "}<small>{links.length}</small></h3>
        {links.slice(0,limit).map(l=><Button key={l.id} className="lib-row" aria-pressed={chosen===l} onClick={()=>pick(l)}>
          <Icon name={l.incoming?"left":"right"}/><span>{l.link?.applications ? serviceTitle(l.link) : l.peer}
          <small>{l.kind} · {l.caption}{l.link?.status==="external" ? (" "+msg("· Внешний сервис")) : l.uncertain ? (" "+msg("· Проверить")) : l.link ? (" "+msg("· Связь найдена")) : ""}</small>
          {l.link?.applications && <small>{callSite(l.link)}</small>}</span></Button>)}
        {links.length>limit && <Button variant="link" onClick={()=>setLimit(limit+24)}>{msg("Показать ещё")}</Button>}
      </div>}
    </div>
  </div>;
}
