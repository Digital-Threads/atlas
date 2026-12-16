import {integrationSites} from "./fixtures/integration-sites.mjs";
import {pathToFileURL} from "node:url";
import {resolve} from "node:path";
import assert from "node:assert/strict";
import {scanSource} from "./fixtures/scan-source.mjs";
import {accessibility} from "./accessibility.mjs";

export async function checkClientPaths(browser){
  const {outputPath}=await scanSource({
    ...integrationSites,
    "migrations/001.sql":'INSERT INTO orders (id,"status") VALUES (1, 2) ON CONFLICT(id) DO NOTHING;',
    "migrations/002.sql":'UPDATE orders SET status=2; INSERT INTO other (id) VALUES (9);',
    "web/package.json":"{}",
    "web/provider.tsx":'import {createApiContext,useApolloFetchAdapterFn} from "api";import {paths} from "./map"; const ctx=createApiContext();export const Provider=props=>{const fetch=useApolloFetchAdapterFn(paths,url);const client=make({fetch});return <ctx.Provider client={client}>{props.children}</ctx.Provider>};export const useShop=ctx.useApi',
    "web/map.ts":'import {BooksDocument} from "./generated";const read=(req,c)=>c.query({query:BooksDocument}); export const paths={"/books":{get:read}}',
    "web/books.graphql":"query books { catalog { id } }",
    "web/list.ts":'import {useShop} from "./provider";export const list=()=>{const api=useShop();return api.get("/books")}',
    "src/catalog.resolver.ts":'@Resolver() class CatalogResolver { @Query() catalog(){return []} }',
    "src/orders.controller.ts":'@Entity("orders") class Order {}\n@Controller("orders") class OrdersController {\nconstructor(@InjectRepository(Order) private readonly repo:Repository<Order>){}\n@Get() @Roles(Role.ADMIN) list(){\n if(\n this.enabled\n ){\n return this.repo.findOne({where:{status:"NEW"}});\n }else{\n throw new Error();\n }\n}}',
    "web/Page.tsx":'import {useOrders} from "./orders";export function OrdersPage(){useOrders();return <div>Incoming orders</div>}',
    "web/no-server.ts":'export function loadInvoice(){const api=useBillingApi();return api.useQuery("get","/invoices/{id}")}',
    "billing.yaml":'openapi: 3.1.0\npaths:\n  /invoices/{id}:\n    get: {}',
    "web/orders.ts":'export const useOrders=()=>fetch("/orders?serial=42")',
  });
  const url=pathToFileURL(resolve(outputPath,"viewer/index.html")).href;
  for(const [width,locale] of [[1366,"ru-RU"],[390,"en-US"],[320,"ru-RU"]]){
    const p=await browser.newPage({offline:true,viewport:{width,height:840},locale,reducedMotion:"reduce"});
    try {
      p.setDefaultTimeout(6000);
      const errors=[];
      p.on("pageerror",e=>errors.push(e.message));
      await p.goto(url);
      await p.locator(".dashboard-start button").filter({hasText:/От экрана|From screen/}).click();
      const input=p.locator(".client-view input");
      await p.locator(".client-filters button").filter({hasText:/Запросы клиента|Client requests/}).click();
      await p.locator(".client-buckets button").filter({hasText:"web"}).click();
      await p.locator(".client-filters button").filter({hasText:/адаптер GraphQL|GraphQL adapter/}).click();
      await p.locator(".client-site").filter({hasText:"Query catalog"}).click();
      await p.locator(".client-bridge .client-destination").click();
      await p.locator(".client-callers>summary").click();
      assert.match(await p.locator(".client-callers").innerText(),/GET \/books/);
      await p.goBack();
      await p.locator(".client-bridge").waitFor();
      await accessibility(p,"GraphQL adapter path");
      await p.locator(".client-view button").filter({hasText:/К списку запросов|Back to requests/}).click();
      assert.match(await p.locator(".client-buckets").first().locator('[aria-pressed=true]').innerText(),/web/);
      await p.locator(".client-filters button").filter({hasText:/Только описание API|API definition only/}).click();
      await input.fill("useBillingApi");
      await p.locator(".client-site").click();
      assert.match(await p.locator(".client-contract").innerText(),/billing.yaml/);
      assert.equal(await p.locator(".client-destination").count(),0);
      assert.match(await p.locator(".client-missing").innerText(),/Реализация|implementation/);
      await accessibility(p,"Client contract boundary");
      await p.reload();
      await p.locator(".client-contract").waitFor();
      await p.locator(".client-view button").filter({hasText:/К списку запросов|Back to requests/}).click();
      await p.locator(".client-site").waitFor();
      assert.equal(await input.inputValue(),"useBillingApi");
      if(width<=430) {
        assert.equal(await p.locator(".client-map").isVisible(),false);
        await p.locator(".client-refine>summary").click();
        assert.equal(await p.locator(".client-map").isVisible(),true);
      }
      assert.equal(await p.locator('.client-filters button[aria-pressed=true]').count(),2);
      await p.locator(".client-filters button").filter({hasText:/Экраны и функции|Screens and functions/}).click();
      await input.fill("Incoming orders");
      await p.locator(".client-unit").click();
      await p.locator(".client-operations summary").click();
      await p.locator(".client-operations button").click();
      assert.equal(await input.inputValue(),"GET /orders");
      assert.equal(await p.locator(".client-path").count(),1);
      assert.match(await p.locator(".client-path").innerText(),/useOrders/);
      assert.equal(await p.locator(".client-content").evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
      await accessibility(p,"Client path");
      await p.locator(".client-destination").click();
      await p.locator(".client-callers>summary").click();
      await p.locator(".client-callers .summary-step").filter({hasText:"useOrders"}).waitFor();
      await p.locator(".storage-effects summary").click();
      await p.locator(".storage-effects .summary-step").filter({hasText:"status"}).first().waitFor();
      await p.locator(".code-rules summary").click();
      await p.locator(".rules-filters button").filter({hasText:/Действия по условиям|Conditional actions/}).click();
      const effect=p.locator(".rule-evidence").filter({hasText:"findOne"}).first();
      assert.match(await effect.locator(".rule-guard").innerText(),/this.enabled/);
      await p.locator(".rules-filters button").filter({hasText:/Права|Permissions/}).click();
      await p.locator(".rule-evidence").filter({hasText:"Role.ADMIN"}).first().waitFor();
      await p.locator(".rules-filters button").filter({hasText:/Условия|Conditions/}).click();
      await p.locator(".rule-evidence button").filter({hasText:"throw new Error"}).click();
      await p.locator(".lib-code .highlight").filter({hasText:"throw new Error"}).waitFor();
      await p.goBack();
      await p.locator(".request-summary").waitFor();
      await p.goBack();
      await p.locator(".client-path").waitFor();
      assert.equal(await input.inputValue(),"GET /orders");
      await p.reload();
      await p.locator(".client-path").waitFor();
      await p.goto(url+"#tab=all&id=table%3Aorders&impact=1&field=status&fieldRole=where");
      await p.locator(".ia-field:not(.ia-sites)").waitFor();
      const impact=p.locator(".ia");
      const picker=impact.locator(".ia-entry input");
      assert.equal(await impact.locator(".ia-depth select").inputValue(),"all");
      assert.match(await impact.locator(":scope>.client-callers>summary").innerText(),/web/);
      await picker.fill("GET /orders?discard=123");
      assert.equal(await picker.inputValue(),"GET /orders");
      await impact.locator(".ia-entry .lib-row").filter({hasText:"GET /orders"}).click();
      await p.reload();
      await impact.locator(".ia-selected").waitFor();
      assert.match(await impact.locator(".ia-selected").innerText(),/GET \/orders/);
      assert.equal(await impact.locator(".ia-counts b").first().innerText(),"1");
      assert.equal(await impact.locator(".ia-proof").count(),1);
      assert.equal(p.url().includes("discard"),false);
      assert.ok(await impact.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await accessibility(p,"Scoped table impact");
      await impact.locator(".ia-selected button").click();
      await picker.waitFor();
      assert.equal(new URLSearchParams(new URL(p.url()).hash.slice(1)).has("impactEntry"),false);
      assert.equal(await p.locator(".ia-field:not(.ia-sites) select").inputValue(),"status");
      await p.locator(".ia-verify .lib-row").filter({hasText:"GET /orders"}).first().waitFor();
      const site=p.locator(".ia-sites select");
      await site.selectOption({index:1});
      await p.reload();
      assert.match(await site.inputValue(),/orders.controller.ts/);
      await p.locator(".ia-verify .lib-row").filter({hasText:"GET /orders"}).first().waitFor();
      await p.locator(".ia-field:not(.ia-sites) select").selectOption("?");
      assert.equal(new URLSearchParams(new URL(p.url()).hash.slice(1)).has("at"),false);
      await p.reload();
      assert.equal(await p.locator(".ia-field:not(.ia-sites) select").inputValue(),"?");
      await p.goto(url+"#route=route%3AGET%3A%2Forders&step=2");
      const history=p.locator("aside button").filter({hasText:/Какие миграции|Migrations that add/});
      assert.match(await history.innerText(),/1$/);
      await history.click();
      const files=p.locator(".data-list [data-id]");
      await files.first().waitFor();
      assert.equal(await files.count(),1);
      await files.first().click();
      const inserted=p.locator(".data-op.is-target");
      await inserted.waitFor();
      assert.match(await inserted.innerText(),/id, status/);
      assert.match(await inserted.innerText(),/конфликте|conflicts/);
      assert.ok(await inserted.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await p.reload();
      await inserted.waitFor();
      await accessibility(p,"Migration inserting rows");
      await p.goBack();
      await p.goBack();
      await history.waitFor();
      await p.goto(url+"#route=route%3APOST%3A%2Fship&step=0");
      await p.locator(".integration-sites summary").click();
      assert.match(await p.locator(".integration-sites").innerText(),/ShipClient.ship/);
      assert.equal(await p.locator(".contract-receiver").count(),1);
      await p.locator(".contract-receiver").click();
      await p.locator(".request-summary").filter({hasText:"Worker.handle"}).waitFor();
      await p.goBack();
      await p.locator(".integration-sites summary").waitFor();
      assert.deepEqual(errors,[]);
      console.log("Client component, server, access, storage, branch, history and reload",width,locale);
    } finally {await p.close();}
  }
}
