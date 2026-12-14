import { cp, mkdtemp, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

export async function infrastructureDemo(dir) {
  const root = dir ?? await mkdtemp(resolve(tmpdir(),"atlas-infra-"));
  await cp("tests/fixtures/nest-app",root,{recursive:true,filter:p=>!p.endsWith(".atlas")});
  await writeFile(resolve(root,"src/stock.service.ts"),`import { Injectable } from "@nestjs/common";
import { Cron, Timeout } from "@nestjs/schedule";
const zone = "Asia/Yerevan";
@Injectable()
export class StockService {
  @Cron("0 15 9,18 * * 1-5", { timeZone: zone })
  async refresh() {
    await this.loadStock();
    return this.sendReport();
  }

  async loadStock() {
    return fetch("https://inventory.example.test/stock");
  }

  sendReport() {
    return fetch("https://reports.example.test/daily");
  }

  @Cron("0 0 * * *", { disabled: true, timeZone: "UTC" })
  archived() { return this.sendReport(); }

  @Timeout("warmup", 5_000)
  warmup() { return this.loadStock(); }
}
`);
  await mkdir(resolve(root,"k8s/preview"),{recursive:true});
  await writeFile(resolve(root,"k8s/preview/empty.yaml"),"kind: Namespace\nmetadata: {name: preview}\n");
  return root;
}
