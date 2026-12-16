import test from "node:test";
import assert from "node:assert/strict";
import { scanProject, buildCatalog, indexCatalog, indexInfrastructure, scheduleActions, scheduleSummary, compareEnvironments, runtimePath } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";
import { smallCases } from "./fixtures/analyzer-cases.mjs";
import { infrastructureDemo } from "./fixtures/infrastructure.mjs";

test("A36 · decorator identity, named timers and uncertain registrations survive projection", async ()=>{
  const {graph}=await scanSource({
    "src/a.ts":`import { Injectable } from "@nestjs/common";
      @Injectable() export class Timers {
        @Cron("0 0,30 * * * *", {disabled:true, timeZone:"UTC"})
        async run() { return this.one() }
        one() { return true; }
        @Interval("update", 10_000) update() {}
        @Timeout(750) once() {}
        // @Cron("0 0 * * *") fake() {}
      }`,
    "src/b.ts":`export class Timers {
      @Cron("0 0 * * *", {disabled: process.env.SKIP})
      run() { return this.two() }
      two() { return true; }
    }`,
  });
  const catalog=indexCatalog(buildCatalog(graph));
  const jobs=indexInfrastructure(catalog).items.filter(n=>n.type==="scheduled_job");
  assert.equal(jobs.length,4);
  const [a,b]=["src/a.ts","src/b.ts"].map(file=>jobs.find(n=>n.file===file && n.label==="Timers.run"));
  assert.equal(a.ops.state,"disabled");
  assert.equal(a.ops.expression,"0 0,30 * * * *");
  assert.equal(a.ops.timeZone,"UTC");
  assert.equal(a.line,3);
  assert.equal(b.ops.state,"unknown");
  assert.deepEqual(scheduleActions(catalog,a).steps.map(s=>s.item.label),["Timers.run","Timers.one"]);
  assert.deepEqual(scheduleActions(catalog,b).steps.map(s=>s.item.label),["Timers.run","Timers.two"]);
  assert.equal(jobs.find(n=>n.ops.kind==="interval").ops.expression,"10000");
  assert.equal(jobs.find(n=>n.ops.kind==="timeout").ops.expression,"750");
});

test("A36 · Bull follows just the matching job callback, including its condition",async ()=>{
  const {graph}=await scanSource(smallCases.extensions);
  const catalog=indexCatalog(buildCatalog(graph));
  const job=indexInfrastructure(catalog).items.find(n=>n.ops.kind==="repeatable_job");
  const {steps}=scheduleActions(catalog,job);
  assert.ok(steps.some(s=>s.edge.conditional && s.item.id.includes("#processor")));
  assert.ok(steps.some(s=>s.item.id==="method:QueueService.run"));
  assert.ok(!steps.some(s=>s.edge.job==="other"));
});

test("A36 · a service can route to several workloads, never across namespaces or an empty selector",async ()=>{
  const manifest=ns=>`kind: Deployment
metadata: {name: api, namespace: @NS}
spec:
  template:
    metadata: {labels: {app: shop}}
    spec: {containers: [{name: web, image: shop:v1}]}
---
kind: Service
metadata: {name: api, namespace: @NS}
spec: {selector: {app: shop}}`.replaceAll("@NS",ns);
  const {graph}=await scanSource({
    "k8s/blue.yaml":manifest("blue-prod")+"\n---\n"+manifest("blue-prod").split("---")[0].replace("name: api","name: canary"),
    "k8s/green.yaml":manifest("green-prod"),
    "k8s/no.yaml":"kind: Service\nmetadata: {name: none, namespace: blue-prod}\nspec: {selector: {}}",
  });
  const catalog=indexCatalog(buildCatalog(graph));
  const index=indexInfrastructure(catalog);
  const service=catalog.nodes.get("infrastructure_service:api:blue-prod");
  assert.deepEqual(index.links(service).map(x=>x.peer.label).sort(),["api","canary"]);
  assert.equal(index.links(catalog.nodes.get("infrastructure_service:none:blue-prod")).length,0);
  assert.equal(index.links(service,"green-prod").length,0);
});

test("A36 · delivery, runtime, comparison and configuration are scoped, even on an empty stand",async ()=>{
  const projectPath=await infrastructureDemo();
  const {graph}=await scanProject({projectPath});
  const data=buildCatalog(graph);
  const catalog=indexCatalog(data),index=indexInfrastructure(catalog);
  assert.ok(index.environments.includes("preview"));
  assert.equal(index.items.filter(n=>index.includes(n,"preview")).length,0);
  const entry=catalog.nodes.get("ingress:atlas-api:production");
  assert.deepEqual(runtimePath(index,entry,"production").map(n=>n.type),["ingress","infrastructure_service","deployment","container"]);
  assert.equal(runtimePath(index,entry,"production").at(-1).label,"api");
  assert.equal(runtimePath(index,entry,"staging").length,0);
  const diff=compareEnvironments(index,"staging","production");
  const row=diff.find(r=>r.left?.type==="deployment" && r.left.label==="atlas-api");
  assert.equal(row.left.ops.replicas,1);
  assert.equal(row.right.ops.replicas,3);
  assert.ok(row.changed);
  assert.ok(compareEnvironments(index,"preview","production").every(r=>!r.left));
  const job=index.items.find(n=>n.label==="deploy-production");
  assert.deepEqual(index.links(job).map(r=>r.edge.type).sort(),["builds","depends_on","deploys","publishes"]);
  const cron=index.items.find(n=>n.ops.kind==="cronjob");
  assert.equal(cron.ops.timeZone,"UTC");
  assert.equal(cron.ops.concurrency,"Forbid");
  assert.ok(scheduleActions(catalog,cron).steps.some(s=>s.item.type==="container_image"));
  assert.doesNotMatch(JSON.stringify(data),/another-value-that-must-never-be-stored|example-secret-must-never-appear|postgresql:\/\/postgres@database/);
});

test("A36 · shared variables and images are scoped by use, with no payloads or commands",async ()=>{
  const app=(env,suspend)=>`kind: CronJob
metadata: {name: digest, namespace: @ENV}
spec:
  schedule: "30 7 * * *"
  suspend: @SUSPEND
  jobTemplate:
    spec:
      template:
        spec:
          containers:
          - name: sender
            image: sender:v4
            command: ["fake-private-command"]
            env: [{name: API_TOKEN, value: "fake-private-value"}]`.replace("@ENV",env).replace("@SUSPEND",String(suspend));
  const {graph}=await scanSource({"k8s/dev.yml":app("dev",true),"k8s/production.yml":app("production",false),
    "Dockerfile":"FROM node:22 AS build\nFROM node:22 AS runtime\nCOPY --from=build /out /app\n"});
  const data=buildCatalog(graph),catalog=indexCatalog(data),index=indexInfrastructure(catalog);
  assert.doesNotMatch(JSON.stringify(data),/fake-private/);
  for (const resource of ["API_TOKEN","sender:v4"]) {
    const item=index.items.find(n=>n.label===resource);
    assert.deepEqual([...index.membership.get(item.id)].sort(),["development","production"]);
    assert.deepEqual(index.links(item,"production",true).map(r=>r.peer.ops.environment),["production"]);
  }
  assert.equal(catalog.nodes.get("scheduled_job:kubernetes:digest:development").ops.state,"suspended");
  assert.equal(catalog.nodes.get("scheduled_job:kubernetes:digest:production").ops.state,"configured");
  assert.ok(index.links(catalog.nodes.get("build_stage:Dockerfile:runtime")).some(r=>r.peer.label==="build"));
});

test("A36 · simple schedules get a readable summary without guessing missing fields",()=>{
  assert.equal(scheduleSummary({expression:"0 15 9,18 * * 1-5"}),"По будням в 09:15 и 18:15");
  assert.equal(scheduleSummary({expression:"*/15 * * * * *"}),"Каждые 15 секунд");
  assert.equal(scheduleSummary({expression:"*/2 * * * * *"}),"Каждые 2 секунды");
  assert.equal(scheduleSummary({expression:"* * * * * *"},"en"),"Every second");
  assert.equal(scheduleSummary({expression:"*/30 * * * * *"},"en"),"Every 30 seconds");
  assert.equal(scheduleSummary({expression:"*/7 * * * * *"}),undefined);
  assert.equal(scheduleSummary({expression:"*/2 2 * * * *"}),undefined);
  assert.equal(scheduleSummary({expression:"*/15 * * * *"}),"Каждые 15 минут");
  assert.equal(scheduleSummary({expression:"30 15 9 * * 1-5"}),undefined);
  assert.equal(scheduleSummary({expression:"10 6 15 * *"}),undefined);
});
