import { writeFile, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { combined } from "./combined.mjs";

export async function messaging(path) {
  const result = await combined(path);
  const {manifest,workspace,dir} = result;
  const origin = resolve(dir,"cms/src/main.ts");
  await writeFile(origin,await readFile(origin,"utf8") + `
@Controller("pages")
export class PublishController {
  constructor(private kafka: ClientKafka, private bus: ClientProxy) {}
  @Post("publish") publish() {
    this.kafka.emit("page.created", {});
    this.bus.emit("page.index", {});
  }
  persist() { return this.outbox.save({ topic:"page.created" }); }
}`);
  const consumer = resolve(dir,"events/src/main.ts");
  await writeFile(consumer,await readFile(consumer,"utf8") + `
@Controller()
export class IndexConsumer {
  @EventPattern("page.*") update() {}
}`);
  manifest.projects.find(p=>p.id==="events").optional = true;
  manifest.channels = [
    { environment:"local", from:"cms/main", client:"kafka", cluster:"dev", transport:"kafka", topic:"page.created",
      subscribers:[
        { group:"mail", replicas:2, target:"events/main", handler:"MailConsumer.send" },
        { group:"audit", replicas:1, target:"events/main", handler:"AuditConsumer.log" },
      ] },
    { environment:"local", from:"cms/main", client:"bus", cluster:"dev", transport:"nats", topic:"page.index",
      subscribers:[
        { group:"index", pattern:"page.*", target:"events/main", handler:"IndexConsumer.update" },
        { group:"analytics", pattern:"page.>", external:"analytics" },
        { group:"other", pattern:"test.page.*", external:"unused" },
      ] },
  ];
  await writeFile(workspace,JSON.stringify(manifest,null,2));
  return result;
}
