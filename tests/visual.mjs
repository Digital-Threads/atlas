import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";

// Linux Chromium, fixed fixture, viewport, DPR and motion. Keep all images
// in the browser process until diffing. No external image service required.
export async function compare(page,out,name) {
  const baseline=resolve("tests/visual",name+".png");
  await page.mouse.move(1,1);
  const style=await page.addStyleTag({content:`
    :root{--font:"Liberation Sans",Arial,sans-serif;--mono:"Liberation Mono",monospace}
    *,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}
  `});
  await page.evaluate(async()=>{
    await document.fonts.ready;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  });
  const actual=await page.screenshot({path:resolve(out,name+"-actual.png"),animations:"disabled"});
  await style.evaluate(node=>node.remove());
  if(process.argv.includes("--update-baselines")){
    await mkdir("tests/visual",{recursive:true});
    await writeFile(baseline,actual);
    return;
  }
  const reference=await readFile(baseline);
  const result=await page.evaluate(async images=>{
    const [expected,current]=await Promise.all(images.map(data=>createImageBitmap(new Blob([Uint8Array.from(atob(data),s=>s.charCodeAt(0))]))));
    const {width,height}=expected;
    if(width!==current.width||height!==current.height) throw new Error("Viewport changed");
    const canvas=document.createElement("canvas");
    canvas.width=width;canvas.height=height;
    const ctx=canvas.getContext("2d",{willReadFrequently:true});
    function pixels(image) {
      ctx.drawImage(image,0,0);
      return ctx.getImageData(0,0,width,height);
    }
    const a=pixels(expected).data, diff=pixels(current),b=diff.data;
    let changes=0;
    for(let i=0;i<a.length;i+=4) {
      if(Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]))>42) {
        changes++;
        b[i]=243;b[i+1]=18;b[i+2]=83;
      } else b[i+3]=65;
    }
    ctx.putImageData(diff,0,0);
    return {fraction:changes/(width*height), image:changes ? canvas.toDataURL().split(",")[1] : null};
  },[reference.toString("base64"),actual.toString("base64")]);
  console.log(name,"pixel difference",result.fraction);
  if(result.fraction>.005){
    await writeFile(resolve(out,name+"-diff.png"),Buffer.from(result.image,"base64"));
    await writeFile(resolve(out,name+"-expected.png"),reference);
  }
  assert.ok(result.fraction<=.005,name+" differs by more than 0.5%");
}
