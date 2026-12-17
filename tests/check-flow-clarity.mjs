import { strict as assert } from "node:assert";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { scanSource } from "./fixtures/scan-source.mjs";

export async function checkFlowClarity(browser,out) {
  const methods="loadOrder validateUser checkAccess findMember loadPermissions verifyOwner fetchCart confirmItems checkStock findInventory reserveItems recalculate verifyDiscount getRate lookupTax computeTotal applyCredit checkLimit preparePayment createInvoice buildReceipt saveReceipt".split(" ");
  const {outputPath}=await scanSource({"src/main.ts":`import {Controller,Get,Injectable,Module} from "@nestjs/common";
@Injectable() export class OrderService {
${methods.map((m,i)=>"  "+m+"(){return "+(methods[i+1]?"this."+methods[i+1]+"()":"true")+"}").join("\n")}
}
@Controller("orders") export class OrderController{
 constructor(private readonly service:OrderService){}
 @Get("receipt") receipt(){return this.service.loadOrder()}
 @Get("lookup") lookup(name:string){return this.service[name]()}
}
@Module({controllers:[OrderController],providers:[OrderService]}) export class OrderModule{}`});
  const base=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
  for(const [width,height,lang] of [[390,844,"ru"],[360,740,"en"],[768,1024,"ru"],[1366,820,"en"]]){
    const page=await browser.newPage({viewport:{width,height},locale:lang,offline:true,hasTouch:width<800,reducedMotion:"reduce"});
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(6000);
    const route=name=>page.goto(base+"?lang="+lang+"#route="+encodeURIComponent("route:GET:/orders/"+name));
    const key=page.locator(".chain-outline");
    const fit=page.locator(".fit-chain");
    try {
      await route("receipt");
      if(width<1161)await page.locator(".transport .toggle").click();
      await fit.click();
      await key.getByText("OrderService.saveReceipt",{exact:true}).waitFor();
      await page.waitForFunction(()=>document.querySelectorAll(".react-flow__node").length===24);
      assert.ok(await key.getByText("GET /orders/receipt",{exact:true}).isVisible());
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      assert.equal(await key.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      await page.screenshot({path:resolve(out,"chain-"+width+".png")});
      const checkpoint=key.getByRole("button").filter({hasText:"OrderService.saveReceipt"});
      if(width<800)await checkpoint.tap();else await checkpoint.press("Enter");
      await key.waitFor({state:"hidden"});
      await page.locator('.react-flow__node.selected[data-id="23"] strong:visible').waitFor();
      await fit.click();
      await key.locator('[aria-current="step"]').getByText("OrderService.saveReceipt",{exact:true}).waitFor();
      await route("lookup");
      const gap=page.locator(".unresolved-call");
      assert.match(await gap.innerText(),/this\.service\[name\]/);
      await gap.click();
      await page.locator(".branch-note").getByText(lang==="ru"?/Имя метода определяется/:/method name is chosen/).waitFor();
      await page.screenshot({path:resolve(out,"gap-"+width+".png")});
      assert.deepEqual(errors,[]);
      console.log("Flow outline and unresolved call",width,lang);
    } catch(error) {
      await page.screenshot({path:resolve(out,"clarity-error.png")});
      throw error;
    } finally {await page.close()}
  }
}
