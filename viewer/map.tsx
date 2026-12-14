import { protocols } from "./labels";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Background, MarkerType, MiniMap, Position, ReactFlow, type Edge, type Node, type ReactFlowInstance } from "@xyflow/react";
import type { FlowStep } from "../src/core/request-flow";
import { Icon } from "./icon";
import { Button, IconButton } from "./ui";
import { card, layout, stepName, title, verbs } from "./scene";

type MapProps = { choices?:()=>void; steps: FlowStep[]; selected: number; select: (i: number, edge?: boolean) => void };

export function FlowMap({ steps, selected, select, choices }: MapProps) {
  const [horizontal, setHorizontal] = useState(false);
  const [flow, setFlow] = useState<ReactFlowInstance>();
  const [zoom, setZoom] = useState(1);
  const [hover, setHover] = useState<number>();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const box = useRef<HTMLDivElement>(null);
  const scene = useMemo(() => layout(steps, horizontal), [steps, horizontal]);
  const overflow = scene.width * zoom + 16 > size.width || scene.height * zoom + 16 > size.height;
  useEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: r }]) => setSize({ width: r.width, height: r.height }));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  function center(instance: ReactFlowInstance, level: number, reset: boolean) {
    const p = scene.points[selected];
    const current = instance.getViewport();
    const axis = (pos: number, total: number, length: number, visible: number, shift: number) => {
      if (total * level <= visible - 12) return (visible - total * level) / 2;
      if (!reset && shift + pos * level >= 8 && shift + (pos + length) * level <= visible - 8) return shift;
      return visible / 2 - (pos + length / 2) * level;
    };
    const x = axis(p.x, scene.width, card.width, size.width, current.x);
    const y = axis(p.y, scene.height, card.height, size.height, current.y);
    void instance.setViewport({ x, y, zoom: level });
  }

  const focus = useEffectEvent(center);
  useEffect(() => {
    if (flow && size.width && size.height) focus(flow, flow.getZoom(), false);
  }, [flow, scene, selected, size]);

  const path = new Set<number>();
  for (let i: number | undefined = selected; i !== undefined; i = steps[i].parent) path.add(i);
  // Our cards have fixed dimensions. Keep their endpoints available on every
  // controlled render, even if a resize observer has not measured the DOM yet.
  const handles: Node["handles"] = horizontal ? [
    { type: "source", position: Position.Right, x: card.width, y: card.height / 2, width: 0, height: 0 },
    { type: "target", position: Position.Left, x: -3, y: card.height / 2, width: 0, height: 0 },
  ] : [
    { type: "source", position: Position.Bottom, x: card.width / 2, y: card.height, width: 0, height: 0 },
    { type: "target", position: Position.Top, x: card.width / 2, y: -3, width: 0, height: 0 },
  ];
  const nodes: Node[] = steps.map((step, i) => ({
    id: String(i), position: scene.points[i], ...card, handles, selected: i === selected,
    className: [step.inferred ? "guess" : "", path.has(i) ? "on-path" : ""].join(" "),
    sourcePosition: horizontal ? Position.Right : Position.Bottom,
    targetPosition: horizontal ? Position.Left : Position.Top,
    ariaLabel: [i + 1, stepName(step), title(step)].join(" · "),
    data: { label: <div className="node-card" title={title(step)}>
      <div><Icon name={step.kind} size={16}/>{stepName(step)}{step.inferred && "?"}<b>{step.order === "source" ? i + 1 : step.order === "parallel" ? "∥" : "?"}</b></div>
      <strong>{title(step)}</strong>
    </div> },
  }));
  const edges: Edge[] = steps.flatMap((step, i) => {
    if (step.parent === undefined) return [];
    const active = path.has(i) || hover === i || hover === step.parent;
    const color = active ? "var(--accent)" : step.inferred ? "var(--inference)" : "var(--edge)";
    const guard=step.guards?.findLast(g=>g.kind==="then" || g.kind==="else");
    const label = step.order==="parallel" ? "∥" : guard ? (guard.kind==="then"?"да":"нет")+" · L"+guard.line : step.remote ? protocols[step.remote.protocol] : step.awaited ? "await" : verbs[step.kind];
    return [{
      id: "link-" + i, className:i===selected?"chosen":"", source: String(step.parent), target: String(i),
      ariaLabel: label + " · " + title(step), label,
      labelStyle: { fill: active ? "var(--accent)" : "var(--edge-text)", fontWeight: 600, fontSize: 12 },
      labelBgStyle: { fill: "var(--canvas)" }, labelBgPadding: [5, 3],
      markerEnd: { type: MarkerType.ArrowClosed, color, width: 15, height: 15 },
      style: { stroke: color, strokeWidth: active ? 2.2 : 1.6, strokeDasharray: step.inferred ? "5 4" : undefined },
      interactionWidth: 22,
    }];
  });
  return <section className="canvas" aria-label="Карта вызовов">
    <div ref={box} className="surface" onKeyDownCapture={e => {
      if (!["Enter", " "].includes(e.key)) return;
      const target = (e.target as Element).closest("[data-id]")?.getAttribute("data-id");
      if (!target) return;
      e.preventDefault();
      select(Number(target.replace("link-", "")), target.startsWith("link-"));
    }}>
      <ReactFlow nodes={nodes} edges={edges} onInit={setFlow}
        nodesDraggable={false} nodesConnectable={false} deleteKeyCode={null}
        minZoom={1} maxZoom={1.8} onMove={(_, v) => setZoom(v.zoom)}
        onNodeClick={(_, node) => select(Number(node.id))}
        onEdgeClick={(_, edge) => select(Number(edge.target), true)}
        onNodeMouseEnter={(_, n) => setHover(Number(n.id))} onNodeMouseLeave={() => setHover(undefined)}>
        <Background gap={20} size={1.1} color="var(--grid)"/>
        {overflow && size.width > 500 && <MiniMap pannable zoomable bgColor="var(--surface)" maskColor="var(--mini-mask)" ariaLabel="Мини-карта"
          nodeColor={n => n.selected ? "var(--accent)" : "var(--mini-node)"} style={{ width: 104, height: 64 }} position="top-left"/>}
      </ReactFlow>
    </div>
    <div className="map-tools">
      {choices && <IconButton name="path" label="Выбрать ветку на карте" aria-haspopup="dialog" className="map-choices" onClick={choices}/>}
      <IconButton name="turn" label="Сменить направление" onClick={() => setHorizontal(!horizontal)}/>
      <span/>
      <IconButton name="minus" label="Уменьшить" disabled={zoom <= 1} onClick={() => flow && center(flow, Math.max(1, zoom - .2), true)}/>
      <Button aria-label="Исходный масштаб" onClick={() => flow && center(flow, 1, true)}>{Math.round(zoom * 100)}%</Button>
      <IconButton name="plus" label="Увеличить" disabled={zoom >= 1.8} onClick={() => flow && center(flow, Math.min(1.8, zoom + .2), true)}/>
      <span/>
      <IconButton name="center" label="Найти выбранный шаг" onClick={() => flow && center(flow, zoom, true)}/>
    </div>
  </section>;
}
