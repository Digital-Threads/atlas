export function duplicateRoutes() {
  const files = {
    "shared.ts": `import { Controller, Get, Module } from "@nestjs/common";
@Controller("common") export class CommonController { @Get() common() { return "shared"; } }
@Module({ controllers: [CommonController] }) export class CommonModule {}`,
    "apps/store/src/test.e2e-spec.ts": `@Controller("orders") class FakeController { @Get() fake() {} }`,
  };
  for (const id of ["store", "admin"]) {
    files["apps/" + id + "/src/main.ts"] = `import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix("v1");
}`;
    files["apps/" + id + "/src/app.module.ts"] = `import {Controller, Get, Inject, Injectable, Module} from "@nestjs/common";
import { CommonModule } from "../../../shared";
@Injectable() export class OrdersService {
  list() { return fetch("https://${id}.invalid/orders"); }
}
@Controller("orders") class OrdersController {
  constructor(@Inject("ORDERS") private readonly orders: OrdersPort) {}
  @Get() list() { return this.orders.list(); }
}
@Module({imports: [CommonModule], controllers: [OrdersController], providers: [{provide: "ORDERS", useClass: OrdersService}]})
export class AppModule {}`;
  }
  return files;
}
