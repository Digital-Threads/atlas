import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {chromium} from "playwright";
import {outbox} from "./fixtures/outbox.mjs";
import {scanWorkspace,mergeRuntimeTrace} from "../dist/index.js";
import {versions} from "./fixtures/versions.mjs";
import {schemaClient} from "./fixtures/schema-client.mjs";

export async function checkBindings(browser,out) {
  await mkdir(out,{recursive:true});
  const v=await versions();
  const g=await schemaClient();
  const scan=async(workspace,folder)=>{
    const {outputPath}=await scanWorkspace({workspace,outputPath:folder});
    return pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
  };
  const same=await scan(v.workspace,"same");
  await v.release(v.checkout,"2.0.0",v.schema.replace("List(","Other("));
  const changed=await scan(v.workspace,"changed");
  const field=await scan(g.workspace,"field");
  await writeFile(g.target,g.resolver+`
@Resolver() class OtherResolver { @Query("product") detail() {return "other";} }`);
  const multiple=await scan(g.workspace,"multiple");
  const relay=await outbox();
  const messages=await scanWorkspace({workspace:relay.workspace});
  const rpc=messages.graph.workspace.links.find(l=>l.protocol==="grpc");
  const event={from:rpc.caller,to:rpc.handler,type:"calls",workspaceRevision:messages.graph.workspace.revision,count:3};
  await writeFile(resolve(messages.outputPath,"runtime.jsonl"),JSON.stringify(event));
  await mergeRuntimeTrace(relay.dir,messages.outputPath);
  const broker=pathToFileURL(resolve(messages.outputPath,"viewer/index.html")).href;
  for (const width of [390,1280]) {
    const page=await browser.newPage({locale:"ru-RU",offline:true,reducedMotion:"reduce",viewport:{width,height:width===390?844:800}});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("console",e=>{if(e.type()==="error") errors.push(e.text());});
    page.setDefaultTimeout(5000);
    const facts=page.locator(".lib-facts");
    const snap=async name=>{
      await page.locator(".lib-wire").evaluate(el=>el.scrollIntoView({block:"start"}));
      assert.ok(await facts.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await page.screenshot({path:resolve(out,name+"-"+width+".png")});
    };
    try {
      await page.goto(same);
      await facts.getByText("Сигнатуры RPC совпадают").waitFor();
      await snap("rpc-versions");
      await facts.getByRole("button",{name:"Открыть путь · GET /pages"}).click();
      await page.locator(".remote .contract-versions").getByText("Сигнатуры RPC совпадают").waitFor();
      await page.goto(changed);
      await facts.getByText("Операция есть только у клиента").waitFor();
      assert.ok(await page.locator(".lib-wire button").last().isDisabled());
      await page.goto(field);
      const chooseField=()=>page.locator(".lib-edges button").filter({hasText:"Query.product"}).filter({hasText:"gateway → catalog"}).first().click();
      await chooseField();
      await facts.getByText("Схема GraphQL",{exact:false}).waitFor();
      await facts.getByRole("button",{name:"Открыть путь · GET /shop",exact:true}).click();
      await page.locator(".line.current[data-line='5']").filter({hasText:"find()"}).waitFor();
      await page.goto(multiple);
      await chooseField();
      await facts.getByText(/несколько подходящих/).waitFor();
      const candidates=facts.getByRole("button",{name:/Кандидат/});
      assert.equal(await candidates.count(),2);
      await snap("schema-choice");
      await candidates.filter({hasText:"OtherResolver"}).click();
      await page.locator(".lib-code .highlight").filter({hasText:"detail()"}).waitFor();
      await page.goto(broker);
      await facts.getByText("Наблюдений связи · 3").waitFor();
      await page.locator(".lib-edges button").filter({hasText:"Outbox"}).click();
      await facts.getByText(/Отправка и доставка не проверены/).waitFor();
      const mail=page.locator(".lib-candidates button").filter({hasText:"mail · events"});
      await mail.waitFor();
      await snap("outbox");
      await mail.click();
      await facts.getByText(/Группа mail · Реплик 2/).waitFor();
      await page.goBack();
      await mail.waitFor();
      await facts.getByRole("button",{name:/gateway.*write.ts.*L5/}).click();
      await page.locator(".lib-code .highlight").filter({hasText:"outbox.save"}).waitFor();
      assert.deepEqual(errors,[]);
      console.log("W05 · versions, retained RPC and GraphQL candidates",width);
    } catch(e) {
      await page.screenshot({path:resolve(out,"bindings-error.png")});
      throw e;
    } finally {await page.close();}
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const browser=await chromium.launch({executablePath:process.env.ATLAS_CHROMIUM_PATH});
  try {await checkBindings(browser,resolve("outputs/browser"));}
  finally {await browser.close();}
}
