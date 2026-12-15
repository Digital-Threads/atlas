import assert from "node:assert/strict";
import { rename, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import ELK from "elkjs/lib/elk.bundled.js";
import { chromium } from "playwright";
import { buildRequestIndex, requestFlow, scanWorkspace, scanProject, serveViewer } from "../../dist/index.js";
import { combined } from "../fixtures/combined.mjs";
import { denseGraph } from "../fixtures/scale.mjs";
import { exercise, frame, p95 } from "./exercise.mjs";
const series=process.argv.includes("--series");
const only = process.argv.find(s=>s.startsWith("--only="))?.slice(7);

const dir = await mkdtemp(resolve(tmpdir(), "atlas-lab-"));
const elk = new ELK();
const engines = ["react", "canvas"];
const { graph } = await scanProject({ projectPath: "tests/fixtures/nest-app", incremental: false, outputPath: resolve(dir, "input") });
const { steps } = requestFlow(buildRequestIndex(graph), "route:POST:/api/users");
const dimensions = { width: 192, height: 78 };
const link = (from, to, label = "calls") => ({ sources: ["n" + from], targets: ["n" + to], label });

function sequence(count, fanout = 1) {
  return {
    labels: Array.from({ length: count }, (_, i) => "Service " + i),
    links: Array.from({ length: count - 1 }, (_, i) => link(Math.floor(i / fanout), i + 1)),
  };
}

const branch = sequence(30, 3);
branch.links.push(link(15, 1, "cycle"), link(0, 1, "retry"));
const dense=denseGraph();
const full={labels:dense.labels,links:dense.links.map(a=>link(...a))};
assert.equal(full.links.length,10000);
const example=await combined();
async function boundary(){
  const {graph}=await scanWorkspace({workspace:example.workspace});
  const rpc=graph.workspace.links.find(l=>l.protocol==="grpc");
  return {labels:[rpc.site,rpc.contract,rpc.server].map(s=>s?s.file+" L"+s.startLine:"Missing implementation"),
    links:[link(0,1,"RPC"),link(1,2,rpc.handler?"implements":"?")]};
}
const workspace=await boundary();
await rename(resolve(example.dir,"catalog"),resolve(example.dir,"unlisted"));
const missing=await boundary();
assert.ok(workspace.labels[2].startsWith("catalog/"));
assert.equal(missing.labels[2],"Missing implementation");
const cases = {
  post: { labels: steps.map(s => s.label), links: steps.slice(1).map((s, i) => link(s.parent, i + 1, s.kind)) },
  branch,
  dense: { labels: full.labels.slice(0, 250), links: full.links.filter(e => Number(e.targets[0].slice(1)) < 250) },
  long: sequence(40),
  workspace, missing,
};
for (const name of engines) {
  const input = name === "react" ? "react.jsx" : "canvas.mjs";
  await build({ entryPoints: ["tests/lab/" + input], outfile: resolve(dir, name + ".js"), bundle: true,
    minify: true, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' } });
  const js = (await stat(resolve(dir, name + ".js"))).size;
  const css = (await readFile(resolve(dir, name + ".css")).catch(() => Buffer.alloc(0))).length;
  console.log(name, { js, css });
}
await writeFile(resolve(dir, "index.html"), "<!doctype html><title>lab</title>");
const browser = await chromium.launch({ executablePath: process.env.ATLAS_CHROMIUM_PATH });
const server = await serveViewer(dir, 0);
console.log("Chromium", browser.version());
try {
  for (const [id, { labels, links }] of Object.entries(cases)) {
    if (only && id !== "dense") continue;
    const start = performance.now();
    const { children } = await elk.layout({
      id: "map", layoutOptions: { "elk.algorithm": "layered", "elk.direction": "DOWN",
        "elk.layered.spacing.nodeNodeBetweenLayers": "70" },
      children: labels.map((label, i) => ({ id: "n" + i, label, ...dimensions })),
      edges: links.map((edge, i) => ({ id: "e" + i, ...edge })),
    });
    const layout = Math.round(performance.now() - start);
    const nodes = children.map(n => ({ ...n, x: n.x - children[0].x + 400, y: n.y - children[0].y + 90 }));
    const edges = links.map((edge, i) => ({ id: "e" + i, ...edge }));
    if (id==="branch") {
      edges[0].offset=-36;
      edges.at(-1).offset=36;
    }
    const scene = { nodes, edges, all:id==="dense"?full.labels:labels };
    const overlap = nodes.filter((n, i) => nodes.slice(0, i).some(o =>
      Math.abs(n.x - o.x) < n.width && Math.abs(n.y - o.y) < n.height)).length;
    assert.equal(overlap, 0);
    await writeFile(resolve(dir, "data.js"), "window.scene=" + JSON.stringify(scene) + `;
      const historyStack=[];
      const output=document.querySelector('output');
      window.pick=id=>{historyStack.push(output.textContent);output.textContent=id;window.highlight(id)};
      document.querySelector('#back').onclick=()=>{const id=historyStack.pop();if(id){output.textContent=id;window.highlight(id)}};
      document.querySelector('input').oninput=e=>document.querySelector('#result').textContent=window.scene.all.find(s=>s===e.target.value)||'';
      for (const node of [...window.scene.nodes,...window.scene.edges]) {
        const b = document.createElement('button');
        b.textContent = node.label;
        b.onclick = () => window.pick(node.id);
        document.querySelector('aside').append(b);
      }`);
    const row = { id, count: nodes.length, layout, overlap };
    for (const engine of engines) {
      const html = `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,">
        ${engine === "react" ? '<link rel="stylesheet" href="react.css">' : ""}
        <style>body{margin:0} #map{position:absolute;inset:0 240px 0 0}
          aside{position:absolute;right:0;width:220px;max-height:90vh;overflow:auto}button{display:block}</style>
        <div id="map"></div><div style="position:absolute;right:0;width:220px"><output></output>
        <button id="back">Back</button><input><span id="result"></span><aside></aside></div>
        <script src="data.js"></script><script src="${engine}.js"></script>`;
      await writeFile(resolve(dir, "lab.html"), html);
      for (const mode of ["file", "http"]) {
        if (only && only !== engine+"-"+mode) continue;
        if (series) console.log(id,engine,mode);
        const url = mode === "file" ? pathToFileURL(dir + "/").href : "http://127.0.0.1:" + server.address().port + "/";
        const errors=[],times=[];
        const long=series&&id==="dense";
        let metrics;
        for(let i=0;i<(long?20:1);i++){
          const page=await browser.newPage({locale:"ru-RU",viewport:{width:1280,height:720},offline:mode==="file"});
          page.setDefaultTimeout(5000);
          page.on("request",r=>{if(!r.url().startsWith(url))errors.push(r.url());});
          page.on("pageerror",e=>errors.push(String(e)));
          const start=performance.now();
          await page.goto(url+"lab.html");
          await page.waitForFunction(()=>window.pan&&window.count()===scene.nodes.length);
          await page.evaluate(frame);
          await page.mouse.click(496,129);
          await page.waitForFunction(()=>document.querySelector("output").textContent==="n0");
          times.push(Math.round(performance.now()-start));
          if(!i) {
            metrics=await exercise(page,id,engine,long);
            if(long) console.log(metrics);
          }
          assert.deepEqual(errors,[]);
          await page.close();
        }
        row[engine+"-"+mode]={ready:p95(times),...metrics};
      }
    }
    console.log(JSON.stringify(row));
  }
} finally {
  server.close();
  await browser.close();
}
