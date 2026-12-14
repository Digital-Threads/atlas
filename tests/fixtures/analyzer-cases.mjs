const nest = 'import { Controller, Get, Injectable, Module } from "@nestjs/common";';
const app = `import { NestFactory } from "@nestjs/core";`;

export const smallCases = {
  direct: {
    "src/main.ts": `${nest}
@Injectable() class PrismaService {}
@Controller("orders") class OrdersController {
  constructor(private readonly prisma: PrismaService) {}
  @Get() list() { return this.prisma.order.findMany(); }
}
@Injectable() class OrdersService {
  constructor(private readonly prisma: PrismaService) {}
  list() { return this.prisma.order.findMany(); }
}
@Controller("proxy") class ProxyController {
  constructor(private readonly orders: OrdersService) {}
  @Get() list() { return this.orders.list(); }
}`,
  },
  routes: {
    "src/main.ts": `${nest}
const address = "known";
@Controller({path: "orders"}) class OrdersController {
  @Get("active") list() { return []; }
  @Get(address) known() { return []; }
  @Get(resolvePath()) unknown() { return []; }
}
@Controller(["items","products"]) class ItemsController { @Get() all() { return []; } }`,
  },
  apps: {
    ...Object.fromEntries(["admin", "store"].map(scope => ["apps/" + scope + "/main.ts", `${nest}
${app}
@Controller("orders") class OrdersController { @Get() list() { return "${scope}"; } }
@Module({controllers: [OrdersController]}) class AppModule {}
async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.setGlobalPrefix("${scope}");
}
bootstrap();`])),
    "apps/store/main.spec.ts": `${nest}
@Controller("orders") class TestController {
  @Get() list() { return []; }
  @Get("test-only") testOnly() {}
}`,
  },
  extensions: {
    "src/main.ts": `${nest}
import { Resolver, Query, Mutation, Subscription } from "@nestjs/graphql";
@Resolver() class EntryResolver {
  @Query() list() { return []; }
  @Mutation({name:"save"}) write() {}
  @Subscription() changed() {}
}
@Injectable() class QueueService {
  constructor(private readonly queue: Queue) {}
  start(enabled: boolean) {
    if (enabled) this.queue.process("audit", () => this.run());
    this.queue.add("audit", {}, {repeat: {cron: "*/15 * * * *"}});
    this.queue.add("other", {});
  }
  run() {}
}
const contract = {list: {method: "GET", path: "/items"}};
@Controller() class ItemsController { @TsRestHandler(contract.list) list() { return []; } }`,
  },
  imports: {
    "src/main.ts": 'import { lookup } from "fixture-helper"; export const demo = () => lookup("sample");',
    "tsconfig.json": '{"compilerOptions":{"moduleResolution":"node","module":"commonjs","experimentalDecorators":true}}',
  },
};
