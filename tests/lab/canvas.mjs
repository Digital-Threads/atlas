import cytoscape from "cytoscape";

const { nodes, edges } = window.scene;
const cy = cytoscape({
  container: document.getElementById("map"),
  layout: { name: "preset", fit: false },
  autoungrabify: true,
  elements: [
    ...nodes.map(({ id, label, x, y, width, height }) => ({
      data: { id, label }, position: { x: x + width / 2, y: y + height / 2 },
    })),
    ...edges.map(({ id, sources, targets, label }) => ({
      data: { id, source: sources[0], target: targets[0], label },
    })),
  ],
  style: [
    { selector: "node", style: { label: "data(label)", "text-valign": "center", width: 192, height: 78,
      "font-size": 14, shape: "round-rectangle", "background-color": "white", "border-width": 1 } },
    { selector: "edge", style: { label: "data(label)", "font-size": 12, "curve-style": "bezier", "control-point-step-size": 95, "target-arrow-shape": "triangle" } },
    { selector:"edge:selected", style:{"line-color":"#2455df","width":3} },
    { selector: "node:selected", style: { "background-color": "#dae6ff" } },
  ],
});
cy.on("tap", "node", e => window.pick(e.target.id()));
cy.on("tap","edge",e=>window.pick(e.target.id()));
cy.on("mouseover","node",e=>window.hovered=e.target.id());
window.highlight=id=>{cy.$(":selected").unselect();cy.getElementById(id).select();};
let hidden;
window.fold=closed=>{
  if(closed) hidden=cy.nodes().filter(n=>!["n0","n1"].includes(n.id())).remove();
  else hidden.restore();
};
window.pan=(x,y,zoom)=>{ cy.viewport({pan:{x,y},zoom}); };
window.locate=()=>({...cy.pan(),zoom:cy.zoom()});
window.position=id=>cy.getElementById(id).renderedMidpoint();
window.count=()=>cy.nodes().length;
