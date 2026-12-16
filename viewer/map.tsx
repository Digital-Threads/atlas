import { msg } from "./i18n";
import { protocols } from "./labels";
import { type CSSProperties, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Background, MarkerType, MiniMap, Position, ReactFlow, type Edge, type Node, type ReactFlowInstance } from "@xyflow/react";
import type { FlowStep } from "../src/core/request-flow";
import { Icon } from "./icon";
import { Button, IconButton, Segments } from "./ui";
import { branchView, layout, stepName, title, verbs } from "./scene";

type MapProps = { openChildren:()=>void; more:boolean; choices?:()=>void; steps: FlowStep[]; selected: number; select: (i: number, edge?: boolean) => void };

// Persist only deliberate camera changes. Resize/fit events must not replace
// the reader's chosen scale or add entries to browser history.
function saveView(values:Record<string,string|undefined>) {
  const hash=new URLSearchParams(location.hash.slice(1));
  if(!hash.has("route")) return;
  for(const [key,value] of Object.entries(values)) {
    if(value===undefined) hash.delete(key);
    else hash.set(key,value);
  }
  history.replaceState(history.state,"","#"+hash.toString());
}

export function FlowMap({ steps, selected, select, choices, openChildren, more }: MapProps) {
  const long = steps.length > 7;
  const scoped = long || steps.some(s=>s.order==="parallel" || s.guards?.some(g=>g.kind==="then" || g.kind==="else"));
  const [saved]=useState(()=>new URLSearchParams(location.hash.slice(1)));
  const level=Number(saved.get("zoom"));
  const initial=level>=.0001 && level<=1.8 ? level : undefined;
  const [branch,setBranch] = useState(()=>scoped && (saved.has("view") ? saved.get("view")==="branch" : long && !steps.some(s=>s.branch)));
  const {path,visible} = useMemo(()=>branchView(steps,selected),[steps,selected]);
  const all = useMemo(()=>steps.map((_,i)=>i),[steps]);
  const ids = branch ? visible : all;
  const parent = steps[selected].parent;
  const children = steps.flatMap((s,i)=>s.parent===selected ? [i] : []);
  const projection = useMemo(()=>{
    if (!branch) return steps;
    const offsets = new Map(ids.map((id,i)=>[id,i]));
    return ids.map(id=>{
      const from=steps[id].parent;
      return {parent:from===undefined ? undefined : offsets.get(from)};
    });
  },[steps,ids,branch]);
  const [direction, setDirection] = useState<boolean|undefined>(saved.has("axis") ? saved.get("axis")==="x" : undefined);
  const [expanded, setExpanded] = useState(false);
  const [fit, setFit] = useState(!initial && (!branch || selected===0));
  const manualZoom = useRef(initial ?? 1);
  const [flow, setFlow] = useState<ReactFlowInstance>();
  const [zoom, setZoom] = useState(initial ?? 1);
  const [hover, setHover] = useState<number>();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const box = useRef<HTMLDivElement>(null);
  const aspect = (size.width - 32) / Math.max(1, size.height - 36);
  const fan = branch && (children.length>1 || (selected===0 && ids.length>3));
  const acrossBranch = direction ?? (fan && size.width>=620);
  // At a fork keep the caller, active method and callees side by side
  // when three readable columns fit. Otherwise prioritise the selected pair.
  const threeColumns = fan && acrossBranch && size.width>=704;
  const gap = threeColumns && size.width<900 ? 48 : 112;
  const cardWidth = !long && !branch ? undefined : Math.max(192, Math.min(290,
    Math.floor(threeColumns ? (size.width-32-gap*2)/3 : size.width-52)));
  // A single chain has no siblings to compete for horizontal space.
  const linear=projection.length>2 && projection.every((step,i)=>!i || step.parent===i-1);
  const verticalWidth=linear ? Math.min(440,Math.max(192,size.width-64)) : cardWidth;
  const [down, across] = useMemo(() => [
    layout(projection,false,aspect,size.height-36,verticalWidth),
    layout(projection,true,aspect,Infinity,cardWidth,gap)
  ], [projection,aspect,size.height,cardWidth,verticalWidth,gap]);
  const scaleFor = (scene: typeof down) => Math.max(.0001, Math.min(1,
    (size.width - 32) / scene.width, (size.height - 36) / scene.height));
  const horizontal = branch ? acrossBranch : direction ?? (scaleFor(across) > scaleFor(down));
  const scene = horizontal ? across : down;
  const {card} = scene;
  const fittedZoom = scaleFor(scene);
  const minZoom = Math.min(.1, fittedZoom, zoom);
  const compact = zoom < .95 || card.height < 78;
  const tiny = zoom < .25 || card.width*zoom < 57;
  const overflow = scene.width * zoom + 16 > size.width || scene.height * zoom + 16 > size.height;
  useEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: r }]) => setSize({ width: r.width, height: r.height }));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  function center(instance: ReactFlowInstance, level: number, reset: boolean) {
    const p = scene.points[ids.indexOf(selected)];
    const current = instance.getViewport();
    const axis = (pos: number, total: number, length: number, visible: number, shift: number, lead = false) => {
      if (total * level <= visible - 12) return (visible - total * level) / 2;
      if (!reset && shift + pos * level >= 8 && shift + (pos + length) * level <= visible - 8) return shift;
      // Keep space for the next column at a fork and avoid a half-empty
      // viewport at the start or end of a branch.
      const centered = visible / 2 - (pos + length / 2) * level;
      if (!scoped || length*level>visible-24) return centered;
      const offset = lead && (length*2+112)*level<=visible-24 ? 12-pos*level : centered;
      return Math.max(visible-12-total*level,Math.min(12,offset));
    };
    const x = axis(p.x, scene.width, card.width, size.width, current.x, horizontal && fan && !threeColumns);
    const y = axis(p.y, scene.height, card.height, size.height, current.y);
    void instance.setViewport({ x, y, zoom: level });
  }

  const focus = useEffectEvent(center);
  useEffect(() => {
    if (!expanded) return;
    function escape(event: KeyboardEvent) {
      if (event.key==="Escape" && !event.defaultPrevented && !document.querySelector("dialog[open]")) {
        event.preventDefault();
        setExpanded(false);
      }
    }
    document.addEventListener("keydown",escape);
    return () => document.removeEventListener("keydown",escape);
  },[expanded]);
  useEffect(() => {
    // Fit a manageable fan at entry. Do not shrink a very wide fan to dots.
    const frame = fit && (!branch || (selected===0 && fittedZoom>=.6));
    if (flow && size.width && size.height) focus(flow, frame ? fittedZoom : manualZoom.current, fit || scoped);
  }, [flow, scene, selected, size, fittedZoom, fit, branch, scoped]);

  function refocus(level: number) {
    saveView({zoom:String(level)});
    manualZoom.current=level;
    setFit(false);
    if (flow) center(flow, level, true);
  }
  function changeView(next:boolean) {
    saveView({view:next ? "branch" : "tree",zoom:!fit || next ? String(manualZoom.current) : undefined});
    setBranch(next);
  }
  function showAll() {
    saveView({view:"tree",zoom:undefined});
    setBranch(false);
    setFit(true);
    if (!branch && flow) center(flow, fittedZoom, true);
  }
  const zoomBy = (delta:number) => refocus(Math.min(1.8, Math.max(minZoom,
    Math.round((zoom + delta) * 100) / 100)));

  // Our cards have fixed dimensions. Keep their endpoints available on every
  // controlled render, even if a resize observer has not measured the DOM yet.
  const handles: Node["handles"] = horizontal ? [
    { type: "source", position: Position.Right, x: card.width, y: card.height / 2, width: 0, height: 0 },
    { type: "target", position: Position.Left, x: -3, y: card.height / 2, width: 0, height: 0 },
  ] : [
    { type: "source", position: Position.Bottom, x: card.width / 2, y: card.height, width: 0, height: 0 },
    { type: "target", position: Position.Top, x: card.width / 2, y: -3, width: 0, height: 0 },
  ];
  const nodes: Node[] = ids.map((i,offset) => {
    const step=steps[i];
    const label=title(step);
    const method=step.kind==="call" || step.kind==="handler";
    const dot=method ? label.lastIndexOf(".") : -1;
    const split=long && !compact && dot>0;
    return {
      id: String(i), position: scene.points[offset], ...card, handles, selected: i === selected,
      className: [step.inferred ? "guess" : "", path.has(i) ? "on-path" : ""].join(" "),
      sourcePosition: horizontal ? Position.Right : Position.Bottom,
      targetPosition: horizontal ? Position.Left : Position.Top,
      ariaLabel: [i + 1, stepName(step), title(step)].join(" · "),
      data: { label: <div className="node-card" title={label}>
        <div><Icon name={step.kind} size={16}/><span>{step.gap?.kind==="external" ? msg("Библиотека") : stepName(step)}{step.inferred && "?"}</span><b>{i+1}</b></div>
        {split ? <strong className="node-method"><small>{label.slice(0,dot)}.</small>{label.slice(dot+1)}</strong>
          : <strong>{compact && method && card.width*zoom<(long && label.length>22 ? 204 : 138) ? label.slice(dot+1) : label}</strong>}
      </div> },
    };
  });
  const fanOut = new Map<number,number>();
  for (const id of ids) {
    const from = steps[id].parent;
    if (from!==undefined) fanOut.set(from,(fanOut.get(from) ?? 0)+1);
  }
  const edges: Edge[] = ids.flatMap(i => {
    const step=steps[i];
    if (step.parent === undefined) return [];
    const active = path.has(i) || hover === i || hover === step.parent;
    const color = active ? "var(--accent)" : step.inferred ? "var(--inference)" : "var(--edge)";
    const guard=step.guards?.findLast(g=>g.kind==="then" || g.kind==="else");
    const label = step.order==="parallel" ? "∥" : guard ? (guard.kind==="then"?msg("да"):msg("нет"))+" · L"+guard.line : step.remote ? protocols[step.remote.protocol] : step.awaited ? "await" : verbs[step.kind];
    const crowded = (horizontal && gap<90) ||
      (scoped && (fanOut.get(step.parent) ?? 0)>2 && !path.has(i) && hover!==i);
    return [{
      id: "link-" + i, className:i===selected?"chosen":"", source: String(step.parent), target: String(i),
      ariaLabel: label + " · " + title(step), label: crowded || (compact && (!active || zoom<.75)) ? undefined : label,
      labelStyle: { fill: active ? "var(--accent)" : "var(--edge-text)", fontWeight: 600, fontSize: 12 },
      labelBgStyle: { fill: "var(--canvas)" }, labelBgPadding: [5, 3],
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 15, height: 15 },
      style: { stroke: color, strokeWidth: (active ? 2.2 : 1.6) / Math.max(.28,Math.min(1,zoom)), strokeDasharray: step.inferred ? "5 4" : undefined },
      interactionWidth: 22,
    }];
  });
  const preview = hover!==undefined && ids.includes(hover) ? hover : selected;
  return <section className="canvas" aria-label={msg("Карта вызовов")} data-expanded={expanded} data-long={long} data-linear={linear && !horizontal && zoom>=.52} data-view={branch ? "branch" : "tree"}
    data-detail={tiny ? "tiny" : compact ? "compact" : "normal"}
    style={{"--zoom-correction":Math.min(tiny ? 4 : 3,1/zoom)} as CSSProperties}>
    <div className={"map-caption"+(scoped ? " map-scope" : "")}>
      {scoped ? <>
        <Segments label={msg("Область карты")}>
          <Button aria-pressed={branch} onClick={()=>changeView(true)} title={msg("Путь к выбранному шагу и его вызовы")}>
            <Icon name="path"/>{msg("Ветка")}</Button>
          <Button aria-pressed={!branch} onClick={()=>changeView(false)} title={msg("Все загруженные шаги в текущем масштабе")}>
            <Icon name="grid"/>{msg("Все шаги")}</Button>
        </Segments>
        <span className="map-count" title={msg("Скрыто шагов в текущем режиме")+" · "+(steps.length-ids.length)}>{msg("На карте ·")+" "}{ids.length}{" "+msg("из")+" "}{steps.length}{more && "+"}</span>
        <Button className="fit-chain" aria-label={msg("Вся цепочка")} title={msg("Вписать все загруженные шаги в окно")}
          aria-pressed={fit && !branch} onClick={showAll}>
          <Icon name="fit"/><span>{msg("Вписать всё")}</span>
        </Button>
      </> : <>
        {tiny ? <Button className="focus-step" variant="outline" onClick={()=>refocus(1)} title={title(steps[selected])}>
          <Icon name="center"/>{msg("К шагу")+" "}{selected+1}<small>{title(steps[selected])}</small>
        </Button> : <div><strong>{msg("Дерево вызовов")}</strong><small>{hover !== undefined || expanded || compact
          ? (msg("Шаг")+" ")+(preview+1)+" · "+title(steps[preview])
          : msg("Выберите шаг, чтобы увидеть его код")}</small></div>}
        <Button className="fit-chain" aria-pressed={fit} onClick={showAll} title={msg("Вписать все шаги в окно")}>
          <Icon name="fit"/>{msg("Вся цепочка")}</Button>
      </>}
      <IconButton name={expanded ? "shrink" : "expand"} label={expanded ? msg("Свернуть карту") : msg("Развернуть карту")}
        onClick={() => setExpanded(!expanded)}/>
    </div>
    {long && <div className="branch-context">
      {parent!==undefined ? <Button variant="link" aria-label={(msg("К вызывающему шагу")+" ")+(parent+1)} onClick={()=>select(parent)} title={title(steps[parent])}>
        <Icon name="left" size={15}/>{msg("Из шага")+" "}{parent+1}
      </Button> : <span>{msg("Начало")}</span>}
      <Button className="focus-step" aria-label={(msg("К шагу")+" ")+(selected+1)} title={(msg("К шагу")+" ")+(selected+1)+" · "+title(steps[selected])}
        onClick={()=>refocus(Math.max(1,zoom))}>
        {tiny && <Icon name="center" size={15}/>}<b>{selected+1}</b>
        <strong>{tiny ? msg("К шагу") : title(steps[selected])}</strong>
      </Button>
      {children.length ? <Button variant="link" onClick={()=>children.length===1 ? select(children[0]) : openChildren()}>
        {children.length===1 ? (msg("Шаг")+" ")+(children[0]+1) : (msg("Вызовы ·")+" ")+children.length}<Icon name="right" size={15}/>
      </Button> : <span>{more ? msg("Пока нет шагов") : msg("Конец ветки")}</span>}
    </div>}
    <div ref={box} className="surface" onKeyDownCapture={e => {
      if (!["Enter", " "].includes(e.key)) return;
      const target = (e.target as Element).closest("[data-id]")?.getAttribute("data-id");
      if (!target) return;
      e.preventDefault();
      select(Number(target.replace("link-", "")), target.startsWith("link-"));
    }}>
      <ReactFlow nodes={nodes} edges={edges} onInit={setFlow}
        nodesFocusable={!long} edgesFocusable={!long}
        nodesDraggable={false} nodesConnectable={false} deleteKeyCode={null}
        minZoom={minZoom} maxZoom={1.8} autoPanOnNodeFocus={false}
        onMoveEnd={(e,v)=>{if(e) saveView({zoom:String(v.zoom)});}}
        onMove={(e, v) => {
          if (e) {manualZoom.current=v.zoom; setFit(false);}
          setZoom(v.zoom);
        }}
        onNodeClick={(_, node) => select(Number(node.id))}
        onEdgeClick={(_, edge) => select(Number(edge.target), true)}
        onNodeMouseEnter={(_, n) => setHover(Number(n.id))} onNodeMouseLeave={() => setHover(undefined)}>
        <Background gap={20} size={1.1} color="var(--grid)"/>
        {overflow && size.width > 500 && size.height > 290 && <MiniMap pannable zoomable bgColor="var(--surface)" maskColor="var(--mini-mask)" ariaLabel={msg("Мини-карта")}
          nodeColor={n => n.selected ? "var(--accent)" : "var(--mini-node)"} style={{ width: 104, height: 64 }} position="top-left"/>}
      </ReactFlow>
    </div>
    <div className="map-tools">
      {choices && <IconButton name="path" label={msg("Выбрать ветку на карте")} aria-haspopup="dialog" className="map-choices" onClick={choices}/>}
      <IconButton name="turn" label={msg("Сменить направление")} onClick={() => {saveView({axis:horizontal ? "y" : "x"});setDirection(!horizontal);}}/>
      <span/>
      <IconButton name="minus" label={msg("Уменьшить")} disabled={zoom <= minZoom} onClick={() => zoomBy(zoom <= .3 ? -zoom/2 : -.2)}/>
      <Button aria-label={msg("Исходный масштаб")} title={msg("Вернуть 100%")} onClick={() => refocus(1)}>{zoom<.01 ? "<1" : Math.round(zoom * 100)}%</Button>
      <IconButton name="plus" label={msg("Увеличить")} disabled={zoom >= 1.8} onClick={() => zoomBy(.2)}/>
      <span/>
      <IconButton name="center" label={msg("Найти выбранный шаг")} onClick={() => refocus(Math.max(1,zoom))}/>
    </div>
  </section>;
}
