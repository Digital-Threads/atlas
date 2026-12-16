import assert from "node:assert/strict";
import test from "node:test";
import { GraphQuery, buildCatalog, indexCatalog, deliveryPoints } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";
import { smallCases } from "./fixtures/analyzer-cases.mjs";

test("conditional registration and schedule belong only to the selected queue and job", async () => {
  const { graph } = await scanSource(smallCases.extensions);
  const query = new GraphQuery(graph);
  const queue = query.findQueues()[0];
  const audit = query.findAsyncFlow(queue.id, "audit");
  const catalog=indexCatalog(buildCatalog(graph));
  const channel=catalog.nodes.get(queue.id);
  const points=deliveryPoints(catalog,channel,"audit");
  assert.ok(points.senders.some(p=>p.item.type==="scheduled_job"));
  assert.ok(points.handlers.some(p=>p.edge.conditional));
  assert.equal(deliveryPoints(catalog,channel,"other").handlers.length,0);
  assert.ok(audit.nodes.some(n => n.metadata?.expression === "*/15 * * * *"));
  assert.ok(audit.edges.some(e => e.type === "delivers_to" && e.metadata.conditional));
  assert.ok(audit.edges.some(e => e.type === "calls" && e.to === "method:QueueService.run" && e.from.includes("#processor")));
  assert.ok(!graph.edges.some(e => e.type === "calls" && e.from === "method:QueueService.start"));
  assert.ok(!query.findAsyncFlow(queue.id, "other").edges.some(e => ["schedules", "delivers_to"].includes(e.type)));
});

test("two queue tokens and a fan-out topic stay distinct", async () => {
  const { graph } = await scanSource({ "src/main.ts": `import { Controller, Injectable } from "@nestjs/common";
@Injectable() class MailService {
  emit() { this.kafka.emit("unhandled", {}); }
  constructor(private kafka: ClientKafka, @InjectQueue("sent") private a: Queue, @InjectQueue("archive") private b: Queue) {}
  start() {
    this.a.process("send", () => this.deliver());
    this.b.process("send", () => this.store());
  }
  deliver() {}
  store() {}
}
@Controller() class Events {
  @EventPattern("order") audit() {}
  @EventPattern("order") notify() {}
}` });
  const query = new GraphQuery(graph);
  const orphan = query.findAsyncFlow("message_topic:unhandled");
  assert.ok(orphan.edges.some(e => e.type === "publishes_to"));
  assert.ok(!orphan.edges.some(e => e.type === "delivers_to"));
  const sent = query.findAsyncFlow("queue:sent", "send");
  assert.ok(sent.nodes.some(n => n.name === "deliver"));
  assert.ok(!sent.nodes.some(n => n.name === "store"));
  assert.equal(query.findAsyncFlow("message_topic:order").edges.filter(e => e.type === "delivers_to").length, 2);
});
