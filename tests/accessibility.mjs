import { resolve } from "node:path";
import assert from "node:assert/strict";

// Run in the test browser only. Never inject a remote script into a report.
export async function accessibility(page,screen) {
  const client=await page.context().newCDPSession(page);
  try {
    const {readFile}=await import("node:fs/promises");
    const script=await readFile(resolve("node_modules/axe-core/axe.min.js"),"utf8");
    await client.send("Runtime.evaluate",{expression:script});
    const findings=await page.evaluate(async()=>{
      const {violations}=await window.axe.run(document,{
        runOnly:{type:"tag",values:["wcag2a","wcag2aa","wcag21a","wcag21aa"]},
        resultTypes:["violations"],
      });
      return violations.flatMap(v=>v.nodes.slice(0,4).map(n=>[v.id,n.target,n.failureSummary]));
    });
    assert.deepEqual(findings,[],screen+" · "+JSON.stringify(findings));
  } finally {await client.detach();}
}

// axe does not compare SVG strokes or focus indicators with the diagram canvas.
// Resolve the CSS tokens in Chromium, including color-mix in each shipped palette.
export async function paletteContrast(page){
  const report=await page.evaluate(()=>{
    const root=document.documentElement;
    const previous=root.dataset.palette;
    const probe=document.createElement("span");
    root.append(probe);
    const ctx=document.createElement("canvas").getContext("2d",{willReadFrequently:true});
    const luminance=token=>{
      probe.style.color="var(--"+token+")";
      ctx.fillStyle=getComputedStyle(probe).color;
      ctx.fillRect(0,0,1,1);
      const [r,g,b]=Array.from(ctx.getImageData(0,0,1,1).data,c=>{
        const n=c/255;
        return n<=.04045?n/12.92:((n+.055)/1.055)**2.4;
      });
      return .2126*r+.7152*g+.0722*b;
    };
    const cases=[
      ["edge","canvas"],["card-path","canvas"],["inference-border","inference-bg"],
      ["inference-border","canvas"],["focus","surface"],["focus","active"],
      ["on-chrome","chrome-input"],["code-file","code-current"],
      ["ink","surface",4.5],["muted","surface",4.5],["edge-text","canvas",4.5],
      ["inference","inference-bg",4.5],["on-accent","accent",4.5],
      ["accent","canvas",4.5],["accent","active",4.5],
    ];
    try{
      return ["default","teal","violet"].flatMap(palette=>{
        root.dataset.palette=palette;
        return cases.map(([ink,paper,target=3])=>{
          const a=luminance(ink),b=luminance(paper);
          return {palette,ink,paper,target,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05)};
        });
      });
    }finally{
      probe.remove();
      if(previous===undefined)delete root.dataset.palette;
      else root.dataset.palette=previous;
    }
  });
  assert.deepEqual(report.filter(r=>r.ratio<r.target),[]);
  for(const palette of ["default","teal","violet"]){
    const results=report.filter(r=>r.palette===palette);
    console.log(palette,"minimum graphics / text",...[3,4.5].map(t=>
      Math.min(...results.filter(r=>r.target===t).map(r=>r.ratio)).toFixed(2)));
  }
}
