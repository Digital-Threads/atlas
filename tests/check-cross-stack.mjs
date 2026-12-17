import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { cross, discover, installFactoryFixture } from "./fixtures/cross-stack.mjs";
import { buildRequestIndex } from "../dist/index.js";

export async function checkCrossStack(browser) {
  const root=await cross();
  const web=resolve(root,"app/apps/web/src/main.ts");
  await mkdir(resolve(root,"app/deploy"));
  await writeFile(resolve(root,"app/deploy/values.yaml"),"env:\n  BOOKS_GRPC_URL: service:5000\n");
  const source=await readFile(web,"utf8");
  const registration='ClientsModule.register([{name:"books.v1",transport:Transport.GRPC,options:{package:"books.v1",url:process.env.BOOKS_GRPC_URL}}])';
  await writeFile(web,'import {ClientsModule,Transport} from "@nestjs/microservices";'+
    source.replace('@Module({controllers:',"@Module({imports:["+registration+"],controllers:"));
  for(const external of [false,true]){
    if(external)await installFactoryFixture(root);
    const {graph,outputPath}=await discover(root);
    const route=buildRequestIndex(graph).routes[0];
    const url=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
    for(const [width,lang] of [[1366,"ru"],[390,"en"]]){
      const page=await browser.newPage({offline:true,viewport:{width,height:820},reducedMotion:"reduce"});
      const errors=[];
      page.on("pageerror",e=>errors.push(e.message));
      page.on("request",r=>{if(/^https?:/.test(r.url()))errors.push(r.url())});
      page.setDefaultTimeout(7500);
      try {
        await page.goto(url+"?lang="+lang+"#"+new URLSearchParams({route:route.id,step:0}));
        const calls=page.locator("aside .request-departures");
        await calls.locator("summary").click();
        await calls.locator(".summary-step").first().click();
        const steps=page.locator(".steps button");
        if(external) {
          const review=page.locator("aside .rpc-review");
          await review.waitFor({state:"attached"});
          assert.match(await review.innerText(),/1\.0\.0.*0\.8\.0/s);
          assert.match(await review.locator(".proto-file-proof").innerText(),/\.proto/);
          assert.equal(await steps.count(),3);
          await review.locator("button").click();
          await page.locator("aside h2").filter({hasText:"BooksService.list"}).waitFor();
          assert.match(await steps.last().innerText(),/Books\.all/);
          await page.locator(".context-trail button").first().click();
          await review.waitFor({state:"attached"});
        }else{
          const proof=page.locator("aside .auto-grpc");
          await proof.waitFor({state:"attached"});
          assert.match(await proof.innerText(),/BOOKS_SERVICE_NAME/);
          assert.match(await proof.innerText(),/apps\/library\/src\/main.ts/);
          assert.equal(await steps.last().getAttribute("aria-current"),"step");
          await page.reload();
          await proof.waitFor({state:"attached"});
          assert.equal(await steps.last().getAttribute("aria-current"),"step");
        }
        await page.goto(url+"?lang="+lang+"#tab=map&mode=calls");
        if(external) {
          await page.locator(".call-list select").last().selectOption("unresolved");
          const group=page.locator(".review-groups button").filter({hasText:"BOOKS_GRPC_URL"});
          await group.click();
          assert.equal(await page.locator(".call-list input").first().inputValue(),"BOOKS_GRPC_URL");
        } else await page.locator(".call-list input").first().fill("books_grpc_url");
        await page.locator(".call-list .lib-row").click();
        const address=page.locator(".lib-facts .address-source").filter({hasText:"BOOKS_GRPC_URL"});
        await address.waitFor();
        if(external){
          const proof=page.locator(".lib-facts .deployment-proof");
          assert.match(await proof.innerText(),/app\/deploy\/values.yaml.*L2/);
          assert.ok(await proof.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        }
        const text=await address.innerText();
        assert.ok(text.includes(lang==="ru"?"Где настроен клиент gRPC":"gRPC client configuration"));
        assert.match(text,/apps\/web\/src\/main.ts.*L[0-9]+/);
        assert.ok(await address.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
        assert.deepEqual(errors,[]);
      } finally {await page.close();}
    }
  }
  const conflict='ClientsModule.registerAsync([{name:"books.v1",useFactory:async()=>({transport:Transport.GRPC,options:{package:"other.v1",url:process.env.BOOKS_GRPC_URL}})}])';
  await writeFile(web,(await readFile(web,"utf8")).replace(registration,conflict));
  const {outputPath}=await discover(root);
  const url=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
  for(const [width,lang] of [[1366,"en"],[390,"ru"]]){
    const page=await browser.newPage({offline:true,viewport:{width,height:820},reducedMotion:"reduce"});
    page.setDefaultTimeout(7500);
    try {
      await page.goto(url+"?lang="+lang+"#tab=map&mode=calls");
      await page.locator(".call-list select").last().selectOption("grpc_registration");
      const call=page.locator(".call-list .lib-row");
      assert.match(await call.innerText(),lang==="ru"?/проверить регистрацию клиента/:/check client registration/);
      await call.click();
      const facts=page.locator(".lib-facts");
      await facts.locator(".deployment-proof").waitFor();
      assert.match(await facts.innerText(),lang==="ru"?/пакет клиента отличается/:/client and server packages differ/);
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    } finally {await page.close();}
  }
  console.log("Automatic gRPC evidence, conflicting async client, separate factory and return to the call site passed");
}
