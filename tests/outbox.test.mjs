import assert from "node:assert/strict";
import {writeFile,readFile} from "node:fs/promises";
import {resolve} from "node:path";
import test from "node:test";
import {scanWorkspace,buildRequestIndex,requestFlow,GraphQuery} from "../dist/index.js";
import {outbox} from "./fixtures/outbox.mjs";

test("R33 · an explicit outbox handoff retains both sites and never creates synchronous delivery",async()=>{
  const {dir,workspace,manifest,body,file,kafka}=await outbox();
  const scan=async()=>{
    await writeFile(workspace,JSON.stringify(manifest));
    const {graph,outputPath}=await scanWorkspace({workspace});
    const out=graph.workspace.links.find(l=>l.protocol==="outbox");
    const query=new GraphQuery(graph);
    const flow=requestFlow(buildRequestIndex(graph),"gateway::route:POST:/orders/new");
    assert.ok(!flow.steps.some(s=>s.target.startsWith("cms::") || s.target.startsWith("events::")));
    assert.ok(!query.findFlowFromRoute("gateway::route:POST:/orders/new").nodes.some(n=>n.id.startsWith("events::")));
    return {out,graph,outputPath};
  };
  const {out,graph,outputPath}=await scan();
  assert.equal(out.caller,"gateway::method:OrderWriter.create");
  assert.equal(out.site.startLine,5);
  assert.equal(out.handler,"cms::method:PublishController.publish");
  assert.equal(out.status,"linked");
  assert.equal(out.server.file,"cms/src/main.ts");
  assert.ok(out.server.startLine>7);
  assert.equal(out.outbox.groups.length,2);
  assert.ok(graph.edges.some(e=>e.type==="references" && e.from===out.caller&&e.to===out.handler && e.metadata.configured));
  assert.match(await readFile(resolve(outputPath,"report.md"),"utf8"),/outbox.*configured only/);
  kafka.outbox.publisher="PublishController.persist";
  const missing=await scan();
  assert.equal(missing.out.reason,"missing_publisher");
  assert.equal(missing.out.handler,undefined);
  kafka.outbox.publisher="PublishController.publish";
  await writeFile(file,body.replace('"page.created"','"test.page.created"'));
  const other=await scan();
  assert.equal(other.out,undefined);
  assert.ok(other.graph.workspace.issues.some(i=>i.includes("outbox_writer")));
  await writeFile(file,body.replace('payload:{}','...dynamic'));
  assert.equal((await scan()).out,undefined);
  await writeFile(file,body);
  manifest.environment="preview";
  const preview=await scan();
  assert.ok(!preview.out && !preview.graph.edges.some(e=>e.metadata?.configured));
  manifest.environment="local";
  const publisher=resolve(dir,"cms/src/main.ts");
  const source=await readFile(publisher,"utf8");
  await writeFile(publisher,source.replace('this.kafka.emit("page.created", {});',''));
  const onlyWrite=await scan();
  assert.equal(onlyWrite.out.reason,"missing_publisher");
  assert.equal(onlyWrite.out.outbox.groups.length,0);
});

test("R34 · two publisher clients inside one method cannot silently share a subscription",async()=>{
  const {dir,workspace}=await outbox();
  const file=resolve(dir,"cms/src/main.ts");
  const source=await readFile(file,"utf8");
  await writeFile(file,source.replace("private kafka:", "private other: ClientKafka, private kafka:")
    .replace('this.bus.emit','this.other.emit("page.created", {}); this.bus.emit'));
  const {graph}=await scanWorkspace({workspace});
  const links=graph.workspace.links.filter(l=>l.protocol==="kafka");
  assert.equal(links.length,2);
  assert.ok(links.every(l=>l.reason==="multiple_publishers" && !l.handler));
  assert.ok(!graph.edges.some(e=>e.type==="delivers_to" && e.metadata?.cluster==="dev" && e.metadata?.transport==="kafka"));
});
