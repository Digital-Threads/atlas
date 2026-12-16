import {writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {messaging} from "./channels.mjs";

export async function outbox(dir) {
  const system=await messaging(dir);
  const file=resolve(system.dir,"gateway/src/write.ts");
  const body=`import {Controller,Post} from "@nestjs/common";
@Controller("orders")
export class OrderWriter {
  @Post("new") async create() {
    await this.outbox.save({topic:"page.created",payload:{}});
  }
}`;
  await writeFile(file,body);
  const kafka=system.manifest.channels[0];
  kafka.outbox={from:"gateway/main",writer:"OrderWriter.create",publisher:"PublishController.publish"};
  await writeFile(system.workspace,JSON.stringify(system.manifest));
  return {...system,file,body,kafka};
}
