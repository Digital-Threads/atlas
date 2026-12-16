import assert from "node:assert/strict";
import { frame } from "./exercise.mjs";

// The first inspection of each service must reveal its own code. Check the
// painted line and the hit target, including when all services use the same names.
export async function inspectServices(page,services) {
  const first=[],again=[];
  for(const round of [0,1])for(const id of services){
    const time=await page.evaluate(async ({id,round})=>{
      const method=id+"::method:SnapshotService.inspect"+round;
      const line=4+round*3;
      const start=performance.now();
      location.hash=new URLSearchParams({tab:"all",id:method,line:String(line)}).toString();
      while(performance.now()-start<5000){
        await new Promise(requestAnimationFrame);
        const el=document.querySelector(".lib-code .highlight code");
        if(!el?.textContent.includes("source-"+id+"-"+round))continue;
        const r=el.getBoundingClientRect();
        if(!el.contains(document.elementFromPoint(r.x+8,r.y+6)))throw new Error("Hidden code "+method);
        await new Promise(requestAnimationFrame);
        return performance.now()-start;
      }
      throw new Error("Missing source line "+method+" L"+line);
    },{id,round});
    (round?again:first).push(time);
  }
  return {first,again};
}

export async function openMap(page) {
  await page.locator(".lib-tabs").getByRole("button",{name:"Карта",exact:true}).click();
  await page.locator(".topo-chart .atlas-core").getByText("gateway").waitFor();
  await page.locator(".topo-chart .react-flow__edge-text").getByText("gRPC",{exact:true}).first().waitFor();
  await page.locator('.topo-chart .react-flow__edge[aria-label*="Входящая cms"] text').click();
  await page.locator(".topo-context h2").getByText("cms → gateway").waitFor();
  await page.evaluate(frame);
  assert.ok(await page.locator(".topo-chart .atlas-core").evaluate(el=>{
    const r=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  }));
  return Math.ceil(await page.evaluate(()=>performance.now()));
}
