import assert from "node:assert/strict";
import { readFile,rename,writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { buildCatalog,buildRequestIndex,getImpact,GraphQuery,indexCatalog,requestFlow,scanWorkspace } from "../dist/index.js";
import { messaging } from "./fixtures/channels.mjs";

test("channel subscriptions respect broker, subject, group, environment and optional handlers, without synchronous delivery", async()=>{
  const {dir,manifest,workspace} = await messaging();
  const run = async()=>{
    await writeFile(workspace,JSON.stringify(manifest));
    return (await scanWorkspace({workspace})).graph;
  };
  const graph = await run();
  const kafka = graph.workspace.links.filter(l=>l.protocol==="kafka");
  assert.equal(kafka.length,2);
  assert.deepEqual(kafka.map(l=>l.channel.replicas),[1,2]);
  assert.ok(kafka.every(l=>l.status==="linked" && l.caller==="cms::method:PublishController.publish"));
  const topic = kafka[0].channel.id;
  const flow = new GraphQuery(graph).findAsyncFlow(topic);
  assert.equal(flow.edges.filter(e=>e.type==="delivers_to").length,2);
  assert.ok(flow.nodes.every(n=>!n.label.includes("persist")));
  const impact = getImpact(indexCatalog(buildCatalog(graph)),topic);
  assert.ok(impact.warnings.includes("incomplete_workspace"));
  assert.equal(impact.paths.filter(p=>p.kind==="receive" && p.inferred).length,2);
  const request = requestFlow(buildRequestIndex(graph),"cms::route:POST:/pages/publish");
  assert.deepEqual(request.steps.filter(s=>s.kind==="publish").map(s=>s.subscriptions.length),[2,2]);
  assert.ok(!request.steps.some(s=>s.target.startsWith("events::")));
  const nats = graph.workspace.links.filter(l=>l.protocol==="nats");
  assert.deepEqual(nats.map(l=>l.status),["external","linked"]);
  assert.equal(nats[1].handler,"events::method:IndexConsumer.update");
  assert.equal(nats[0].handler,undefined);
  assert.ok(!graph.workspace.links.some(l=>l.destination==="unused"));
  manifest.environment = "stage";
  const isolated = await run();
  assert.ok(!isolated.workspace.links.some(l=>l.channel));
  assert.ok(!isolated.edges.some(e=>e.metadata?.configured));
  manifest.environment = "local";
  await rename(resolve(dir,"events"),resolve(dir,"missing"));
  const partial = await run();
  assert.equal(partial.workspace.links.filter(l=>l.reason==="missing_project").length,3);
  manifest.channels[0].subscribers[1].group="mail";
  await assert.rejects(run(),/duplicate-group/);
});

test("Bull crosses roots only for an explicit literal queue and matching named job, never as a synchronous call",async()=>{
  const {dir,manifest,workspace}=await messaging();
  const publisher=resolve(dir,"cms/src/jobs.ts");
  const consumer=resolve(dir,"events/src/jobs.ts");
  const sender=`import { Controller, Post } from "@nestjs/common";
@Controller("jobs")
class JobsController {
  constructor(@InjectQueue("reports") private queue: Queue) {}
  @Post("now") now() { return this.queue.add("send", {}); }
  @Post("archive") archive() { return this.queue.add("archive", {}); }
}`;
  const worker=`import { Processor, Process } from "@nestjs/bull";
@Processor("reports")
export class ReportsProcessor {
  @Process("send") run() {}
  @Process("archive") archive() {}
}`;
  await writeFile(publisher,sender);
  await writeFile(consumer,worker);
  const sub={group:"delivery",target:"events/main",handler:"ReportsProcessor.run",replicas:2};
  const channel={transport:"bull",from:"cms/main",environment:"local",client:"reports",topic:"send",cluster:"jobs-local",subscribers:[sub]};
  const run=async()=>{
    await writeFile(workspace,JSON.stringify(manifest));
    const {graph}=await scanWorkspace({workspace});
    return {graph,links:graph.workspace.links.filter(l=>l.protocol==="bull")};
  };
  assert.equal((await run()).links.length,0);
  manifest.channels.push(channel);
  const {graph,links}=await run();
  assert.equal(links.length,1);
  const [link]=links;
  assert.equal(link.status,"linked");
  assert.equal(link.handler,"events::method:ReportsProcessor.run");
  assert.equal(link.site.startLine,5);
  assert.equal(link.server.startLine,4);
  assert.equal(link.channel.replicas,2);
  const queue=link.channel.id;
  const flow=new GraphQuery(graph);
  assert.ok(flow.findAsyncFlow(queue,"send").nodes.some(n=>n.id===link.handler));
  assert.ok(!flow.findAsyncFlow(queue,"archive").nodes.some(n=>n.id===link.handler));
  const index=buildRequestIndex(graph);
  const post=requestFlow(index,"cms::route:POST:/jobs/now");
  assert.deepEqual(post.steps.at(-1).subscriptions,[link.id]);
  assert.ok(!post.steps.some(s=>s.target===link.handler));
  const impact=getImpact(indexCatalog(buildCatalog(graph)),link.handler);
  assert.ok(impact.paths.some(p=>p.source.id==="cms::route:POST:/jobs/now"));
  assert.ok(!impact.paths.some(p=>p.source.id==="cms::route:POST:/jobs/archive"));
  sub.handler="ReportsProcessor.archive";
  assert.equal((await run()).links[0].reason,"missing_handler");
  sub.handler="ReportsProcessor.run";
  await writeFile(consumer,worker.replace('@Processor("reports")','@Processor("other")'));
  assert.equal((await run()).links[0].reason,"missing_handler");
  await writeFile(consumer,worker.replace('@Process("send")','@Process(send)'));
  assert.equal((await run()).links[0].reason,"missing_handler");
  await writeFile(publisher,sender.replace('InjectQueue("reports")','InjectQueue(reports)'));
  assert.equal((await run()).links.length,0);
  await writeFile(publisher,sender);
  manifest.environment="other";
  assert.equal((await run()).links.length,0);
});

test("subscriber scope, explicit transport and named handler conflicts cannot create a delivery edge",async()=>{
  const {workspace,manifest,dir}=await messaging();
  const [channel]=manifest.channels;
  const [mail]=channel.subscribers;
  const run=async()=>{
    await writeFile(workspace,JSON.stringify(manifest));
    const {graph}=await scanWorkspace({workspace});
    const links=graph.workspace.links.filter(l=>l.protocol==="kafka");
    const calls=graph.edges.filter(e=>e.metadata?.configured && e.metadata.group==="mail");
    assert.equal(links.length,2);
    const link=links.find(l=>l.channel.group==="mail");
    assert.equal(calls.length,link.handler?1:0);
    return link;
  };
  channel.prefix="local.";
  mail.replicas=25;
  for (const [field,value] of Object.entries({environment:"stage",cluster:"other",prefix:"stage.",transport:"nats"})) {
    mail[field]=value;
    const link=await run();
    assert.equal(link.reason,"channel_scope");
    assert.equal(link.status,"unresolved");
    assert.equal(link.handler,undefined);
    assert.deepEqual(link.channel.mismatch,{field,expected:channel[field],actual:value});
    delete mail[field];
  }
  Object.assign(mail,{environment:"local",cluster:"dev",prefix:"local.",transport:"kafka"});
  const confirmed=await run();
  assert.equal(confirmed.status,"linked");
  assert.equal(confirmed.channel.replicas,25);
  const name=resolve(dir,"events/src/main.ts");
  const original=await readFile(name,"utf8");
  await writeFile(name,original.replace('"page.created") send','"page.created",Transport.NATS) send'));
  const rejected=await run();
  assert.equal(rejected.channel.mismatch.field,"transport");
  assert.equal(rejected.channel.candidate.id,confirmed.handler);
  assert.equal(rejected.handler,undefined);
  await writeFile(name,original.replace('"page.created") send','"page.archived") send'));
  const other=await run();
  assert.equal(other.handler,undefined);
  assert.deepEqual(other.channel.mismatch,{field:"pattern",expected:"page.created",actual:"page.archived"});
});
