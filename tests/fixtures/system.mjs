import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { combined } from "./combined.mjs";
import { infrastructureDemo } from "./infrastructure.mjs";
import { writeSources } from "./scan-source.mjs";

export const orders = {
  "src/orders.controller.ts": `import { Controller, Post, Delete, Injectable } from "@nestjs/common";

@Injectable() class PrismaService {}
@Controller("orders")
export class OrdersController {
  constructor(private readonly prisma: PrismaService) {}

  @Post()
  create() {
    return this.prisma.order.create({ data: {} });
  }

  @Post("draft")
  draft() { return { pending: true }; }

  @Delete(":id")
  cancel() {
    return { accepted: true };
  }
}
`,
};

export async function systemDemo(path) {
  const result = await combined(path);
  const {dir,workspace,manifest}=result;
  await infrastructureDemo(resolve(dir,"inventory"));
  for (const id of ["orders","returns"]) await writeSources(resolve(dir,id),orders);
  for (const id of ["inventory","orders","returns"]) manifest.projects.push({id,path:"./"+id,role:"service"});
  await writeFile(workspace, JSON.stringify(manifest,null,2));
  return result;
}
