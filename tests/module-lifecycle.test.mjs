import assert from "node:assert/strict";
import test from "node:test";
import { buildRequestIndex, requestFlow } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";
import { readCatalog, readFlow } from "./fixtures/offline.mjs";

test("module declarations follow named constant exports, flag conditional and opaque lists, and reject unrelated classes",async()=>{
  const {graph,outputPath}=await scanSource({
    "src/a.ts":`
      @Controller("one") export class SharedController { @Get() list() {} }
      @Controller("worker") class Worker { @Get() run() {} }
      const group = [SharedController] as const;
      export const controllers = [...group, ...group, ...(isEnabled ? [Worker] : [])];
      @Injectable() class Tasks { @Cron("0 0 * * *") refresh() {} }
      const a = [...b]; const b = [...a];
      export const providers = [
        { provide: TaskToken, useClass: Tasks },
        { provide: Unknown, useFactory: () => chooseAtRuntime("secret-string") },
        ...a, ...getServices()
      ];
    `,
    "src/barrel.ts":'export { controllers as routes, providers } from "./a";',
    "src/b.ts":'@Controller("two") export class SharedController { @Get() other() {} }',
    "src/main.ts":`
      import { Module } from "@nestjs/common";
      import { routes, providers } from "./barrel";
      const feature = { controllers:routes, providers };
      @Module(feature) class FeatureModule {}
      @Module({controllers:[SharedController]}) class UncertainModule {}
      @Module(setup()) class DynamicModule {}
    `,
  });
  const {nodes,edges}=await readCatalog(outputPath);
  const from=id=>edges.filter(e=>e.from===id);
  const getModule=name=>nodes.find(n=>n.label===name && n.type==="module");
  const feature=getModule("FeatureModule");
  const links=from(feature.id);
  const owners=links.filter(e=>e.type==="contains").map(e=>nodes.find(n=>n.id===e.to).file);
  assert.deepEqual(owners,["src/a.ts"]);
  assert.ok(links.some(e=>e.conditional && e.type==="references" && e.to.endsWith(":Worker")));
  const registration=links.find(e=>e.type==="provides" && e.to.includes("TaskToken"));
  assert.ok(from(registration.to).some(e=>e.providerStrategy==="useClass" && e.to.endsWith(":Tasks")));
  assert.deepEqual(feature.moduleIssues.map(i=>i.reason).sort(),["conditional","cycle","dynamic","factory"]);
  assert.ok(feature.moduleIssues.every(i=>i.file==="src/a.ts" && i.line>0));
  assert.doesNotMatch(JSON.stringify(feature.moduleIssues),/secret-string/);
  assert.equal(getModule("UncertainModule").moduleIssues[0].reason,"ambiguous");
  assert.ok(!from(getModule("UncertainModule").id).some(e=>e.type==="contains"));
  assert.equal(getModule("DynamicModule").moduleIssues[0].reason,"dynamic");
  assert.equal(graph.nodes.filter(n=>n.type==="module" && n.metadata?.moduleIssues).length,3);
});

test("HTTP checks and method exits are scoped to each Nest app and serialized without argument values",async()=>{
  const {graph,outputPath}=await scanSource({
    "src/main.ts":`
      import { Module, Controller, UseGuards, Post, HttpCode } from "@nestjs/common";
      import { APP_GUARD, NestFactory } from "@nestjs/core";
      import { setup } from "./setup";
      @UseGuards(SessionGuard) @Controller("orders") class OrdersController {
        @Post() @UseGuards(RoleGuard) @HttpCode(202)
        create(@Body(new ParsePipe()) body:Input):Result {
          setTimeout(()=> { throw new DeferredError(); });
          if (!body) throw new InvalidInput("private-message");
          return { ok:true, token:"private-value" };
          return unreachable();
        }
      }
      @Module({controllers:[OrdersController]}) class OrdersModule {}
      @Module({imports:[OrdersModule], providers:[{ provide: APP_GUARD, useClass: TenantGuard }]}) class SiteModule {}
      @Module({imports:[OrdersModule]}) class AdminModule {}
      async function boot() {
        const site=await NestFactory.create(SiteModule);
        const admin=await NestFactory.create(AdminModule);
        site.setGlobalPrefix("site");
        admin.setGlobalPrefix("staff");
        setup(site);
        admin.useGlobalFilters(new AdminFilter());
        const unused=()=>site.useGlobalGuards(new UnusedGuard());
      }
    `,
    "src/setup.ts":'export function setup(app:App) { app.useGlobalPipes(new ValidationPipe({ key:"private-option" })); }',
  });
  const index=buildRequestIndex(graph);
  const offline=await readFlow(outputPath);
  for(const prefix of ["site","staff"]) {
    const route=index.routes.find(r=>r.label==="POST /"+prefix+"/orders");
    assert.ok(route);
    const contract=requestFlow(index,route.id).steps[1].contract;
    assert.deepEqual(JSON.parse(JSON.stringify(contract)),requestFlow(offline,route.id).steps[1].contract);
    assert.equal(contract.declared,true);
    assert.equal(contract.result,"Result");
    const facts=contract.lifecycle;
    const app=facts.filter(f=>f.scope==="application");
    assert.deepEqual(app.map(f=>f.name).sort(),prefix==="site"?["TenantGuard","ValidationPipe"]:["AdminFilter"]);
    if(prefix==="site") assert.equal(app.find(f=>f.kind==="pipe").file,"src/setup.ts");
    assert.deepEqual(facts.filter(f=>f.scope!=="application").map(f=>[f.scope,f.kind,f.name]),[
      ["controller","guard","SessionGuard"],["handler","guard","RoleGuard"],["handler","status","202"],
      ["parameter","pipe","ParsePipe"],["handler","throw","InvalidInput"],["handler","return","{ ok, token }"],
    ]);
    assert.ok(facts.find(f=>f.kind==="throw").conditional);
    assert.ok(facts.every(f=>f.file && f.line>0));
    assert.doesNotMatch(JSON.stringify(facts),/private-|DeferredError|unreachable|UnusedGuard/);
  }
});

test("inline middleware belongs to its configured verb and path, with no synthetic parameter class",async()=>{
  const {graph,outputPath}=await scanSource({"src/main.ts":`
    import { Module, Controller, Get, Post, RequestMethod } from "@nestjs/common";
    @Controller("jobs") class JobsController {
      @Post() create() {}
      @Get() list() {}
      @Post("retry") retry() {}
    }
    @Module({controllers:[JobsController]}) class JobsModule {
      configure(consumer:MiddlewareConsumer) {
        consumer.apply((req:Request, res:Response, next:NextFunction)=>{ next(); })
          .forRoutes({path:"jobs",method:RequestMethod.POST});
        consumer.apply(OtherMiddleware).exclude("jobs").forRoutes("jobs");
      }
    }
    const site = await NestFactory.create(JobsModule);
    site.setGlobalPrefix("v1");
  `});
  const index=await readFlow(outputPath);
  assert.equal(index.routes.length,3);
  for(const route of index.routes){
    const hooks=requestFlow(index,route.id).steps[1].contract.lifecycle.filter(f=>f.kind==="middleware");
    assert.equal(hooks.length,route.label==="POST /v1/jobs" ? 1 : 0);
    if(hooks.length) {
      assert.equal(hooks[0].sourceMethod,"method:JobsModule.configure");
      assert.equal(hooks[0].line,10);
    }
  }
  assert.ok(!graph.nodes.some(n=>n.id==="middleware:Request"));
  assert.equal(graph.nodes.find(n=>n.id==="module:JobsModule").metadata.moduleIssues[0].field,"middleware");
});
