import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { addServiceLoad } from "./large-workspace.mjs";
import { outbox } from "./outbox.mjs";

export async function impactSystem(root) {
  const sample=await outbox(root);
  const {dir,manifest,workspace}=sample;
  const save=(path,content)=>writeFile(resolve(dir,path),content);
  const original=await readFile(resolve(dir,"contract/catalog.proto"),"utf8");
  const schema=original.replace("string title = 1;", "string title = 1; string slug = 2;");
  const installed="gateway/node_modules/catalog-proto";
  await mkdir(resolve(dir,installed),{recursive:true});
  await save(installed+"/package.json",'{"name":"catalog-proto","version":"1.0.0"}');
  await save(installed+"/catalog.proto",schema);
  await save("contract/package.json",'{"name":"catalog-proto","version":"2.0.0"}');
  await save("contract/catalog.proto",schema);
  const methods=`import {Controller, Get} from "@nestjs/common";
import {firstValueFrom as one} from "rxjs";
@Controller("cards")
export class CardsController {
  constructor(private readonly client: ClientGrpc) {}
  @Get("summary") async summary() {
    const rpc = this.client.getService<Catalog>("Catalog");
    const page = await one(rpc.list({}));
    return page.title;
  }
  @Get("slug") async slug() {
    const rpc = this.client.getService<Catalog>("Catalog");
    const {slug: key} = await one(rpc.list({}));
    return key;
  }
  @Get("raw") async raw() {
    const rpc = this.client.getService<Catalog>("Catalog");
    const page = await one(rpc.list({}));
    const other = (page: any) => page.title;
    return page;
  }
}`;
  await save("gateway/src/cards.ts",methods);
  await save("gateway/src/cards.spec.ts",`import { CardsController } from "./cards";
const cards = new CardsController(client);
it("returns a title", async () => expect(await cards.summary()).toBe("item"));`);
  await save("events/src/mail.spec.ts",`import { MailConsumer } from "./main";
it("sends a notification", () => new MailConsumer().send());`);
  await save("cms/src/jobs.ts",`import { Controller, Post } from "@nestjs/common";
@Controller("jobs")
class JobsController {
  constructor(@InjectQueue("reports") private queue: Queue) {}
  @Post("now") now() { return this.queue.add("send", {}); }
  @Post("archive") archive() { return this.queue.add("archive", {}); }
}`);
  await save("events/src/jobs.ts",`import { Processor, Process } from "@nestjs/bull";
@Processor("reports")
export class ReportsProcessor {
  @Process("send") run() {}
  @Process("archive") archive() {}
}`);
  manifest.channels.push({transport:"bull",from:"cms/main",environment:"local",client:"reports",topic:"send",cluster:"jobs-local",
    subscribers:[{group:"delivery",target:"events/main",handler:"ReportsProcessor.run",replicas:2}]});
  await cp(new URL("./nest-app",import.meta.url),resolve(dir,"storage"),{recursive:true,filter:p=>!p.endsWith(".atlas")});
  manifest.projects.push({id:"storage",path:"./storage",role:"service"});
  await save("atlas.workspace.yaml",JSON.stringify(manifest,null,2));
  if(process.env.ATLAS_LARGE_WORKSPACE==="full")await addServiceLoad(dir,["gateway","archive","cms","catalog","events"]);
  return {dir,manifest,workspace,schema,methods,save};
}
