import { scanSource } from "./scan-source.mjs";

export function firstProject() {
  return scanSource({
    "src/app.ts": `
      import { Module, Injectable, Controller, Get, Post } from "@nestjs/common";
      @Injectable() class PrismaService {}
      @Injectable() class StockService {
        constructor(private readonly prisma:PrismaService) {}
        start() { setTimeout(()=>this.reserve(),10); }
        reserve() { setTimeout(()=>this.commit(),10); }
        commit() {
          if (process.env.AVAILABLE) return this.save();
        }
        save() { return this.prisma.product.create({data:{}}); }
        retry() { try { return this.save(); } catch { this.start(); } }
        loop() { this.start(); this.loop(); }
      }
      @Controller("products") class InventoryController {
        constructor(private readonly stock:StockService) {}
        @Get(":id") lookup() { return this.stock.start(); }
        @Post(":id") update() { return this.stock.retry(); }
        @Get("loop") loop() { return this.stock.loop(); }
      }
      @Injectable() export class Worker {
        constructor(private readonly stock:StockService) {}
        @Cron("0 0 * * *") sync() { this.stock.start(); }
        @OnEvent("stock.updated") refresh() { this.stock.save(); }
      }
      @Module({controllers:[InventoryController],providers:[Worker,StockService,PrismaService]})
      export class CatalogModule {}
    `,
    "src/worker.spec.ts": `import { Worker } from "./app"; it("sync",()=>new Worker().sync());`,
  });
}
