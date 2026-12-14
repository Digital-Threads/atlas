import assert from "node:assert/strict";

export const frame = ()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done())));
export const p95 = a=>a.sort((x,y)=>x-y)[Math.ceil(a.length*.95)-1];

export async function exercise(page,id,engine,series) {
  const output=page.locator("output");
  const cdp=await page.context().newCDPSession(page);
  const heap=async()=>Math.round((await cdp.send("Runtime.getHeapUsage")).usedSize/1048576);
  const initial=await heap();
  await page.waitForFunction(()=>window.hovered==="n0");
  await page.locator("aside button").nth(1).press("Enter");
  assert.equal(await output.innerText(),"n1");
  await page.locator("#back").click();
  assert.equal(await output.innerText(),"n0");
  if(id==="workspace" || id==="missing") {
    await page.evaluate(()=>window.fold(true));
    await page.waitForFunction(()=>window.count()===2);
    await page.locator("aside button").nth(1).press("Enter");
    await page.evaluate(()=>window.fold(false));
    await page.waitForFunction(()=>window.count()===3);
    await page.locator("aside button").nth(2).press("Enter");
    assert.equal(await output.innerText(),"n2");
    assert.equal((await page.locator("aside button").nth(2).innerText()).startsWith("Missing"),id==="missing");
    for(const expected of ["n1","n0"]) {
      await page.locator("#back").click();
      assert.equal(await output.innerText(),expected);
    }
  }
  const ids=await page.evaluate(()=>scene.edges.filter(e=>e.sources[0]==="n0"&&e.targets[0]==="n1").map(e=>e.id));
  assert.equal(ids.length,id==="branch"?2:1);
  for(const edge of ids){
    const point=await page.evaluate(edge=>window.position(edge),edge);
    await page.evaluate(({x,y})=>window.pan(500-x,300-y,1),point);
    await page.evaluate(frame);
    const target=await page.evaluate(edge=>window.position(edge),edge);
    await page.mouse.click(target.x,target.y);
    assert.equal(await output.innerText(),edge,engine+" "+id+" "+edge);
    await page.evaluate(()=>window.pan(0,0,1));
    await page.evaluate(frame);
  }
  await page.evaluate(()=>window.pan(41,23,1.15));
  await page.evaluate(frame);
  const samples=await page.evaluate(async long=>{
    const result={select:[],expand:[],search:[],frames:[]};
    const tick=()=>new Promise(r=>requestAnimationFrame(r));
    const wait=async()=>{await tick();await tick();};
    const start=window.locate();
    const measure=async(fn,kind)=>{
      const stamp=performance.now();
      fn();
      await wait();
      result[kind].push(Math.round(performance.now()-stamp));
    };
    for(let n=0;n<(long?100:1);n++){
      await measure(()=>window.pick("n"+(n%2)),"select");
      const search=document.querySelector("input");
      await measure(()=>{
        search.value=window.scene.all.at(-1-n%2);
        search.dispatchEvent(new Event("input"));
      },"search");
      if(document.querySelector("#result").textContent!==search.value) throw new Error("unsearchable");
      window.fold(true);
      await wait();
      if(window.count()!==2) throw new Error("fold");
      await measure(()=>window.fold(false),"expand");
      if(window.count()!==scene.nodes.length) throw new Error("unfold");
    }
    const end=window.locate();
    if(Math.abs(end.x-start.x)>.5||Math.abs(end.y-start.y)>.5||Math.abs(end.zoom-start.zoom)>.01||end.zoom<1.1)
      throw new Error("changed anchor");
    for(let run=0;run<(long?3:1);run++){
      const t=performance.now();
      let last=await tick();
      while(performance.now()-t<(long?10000:200)){
        window.pan(41+Math.sin(last/380)*65,23,1.15);
        const now=await tick();
        result.frames.push(Math.round(now-last));
        last=now;
      }
    }
    return result;
  },series);
  return {...Object.fromEntries(Object.entries(samples).map(([name,v])=>[name,p95(v)])),heapMiB:Math.max(initial,await heap())};
}
