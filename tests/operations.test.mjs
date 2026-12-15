import assert from "node:assert/strict";
import test from "node:test";
import { buildRequestIndex, matchRequestRoutes, requestFlow } from "../dist/index.js";
import { smallCases } from "./fixtures/analyzer-cases.mjs";
import { scanSource } from "./fixtures/scan-source.mjs";

test("literal routes expand arrays, retain unresolved handlers and never expose expressions as paths", async () => {
  const { graph } = await scanSource(smallCases.routes);
  const index = buildRequestIndex(graph);
  assert.deepEqual(graph.nodes.filter(n => n.type === "route").map(n => n.label).sort(),
    ["GET /items", "GET /orders/active", "GET /orders/known", "GET /products"]);
  const unresolved = index.routes.find(r => r.addressUnknown);
  assert.equal(unresolved.handlers[0].label, "OrdersController.unknown");
  assert.deepEqual(requestFlow(index, unresolved.id).warnings, ["unknown_address"]);
  assert.ok(!JSON.stringify(index.routes).includes("resolvePath"));
});

test("distinguish versions and hosts, preserve local contracts and decline unavailable imports", async () => {
  const { graph } = await scanSource({
    "src/contract.ts": 'export const contract = {list: {method: "GET", path: "/items"}} as const;',
    "src/main.ts": `import {Controller, Get, Version} from "@nestjs/common";
import {contract as shop} from "./contract";
import {other} from "not-installed";
@Controller({path: "orders", host: "store.example", version: "1"}) class OrdersController {
  @Get(["active", "new"]) list() {}
  @Get("active") @Version("2") listV2() {}
  @TsRestHandler(shop.list) items() {}
  @TsRestHandler(other.details) details() {}
}`,
  });
  const index = buildRequestIndex(graph);
  const matches = matchRequestRoutes(index, "GET /orders/active").exact;
  assert.equal(matches.length, 2);
  assert.deepEqual(matches.map(r => r.constraints.join("/")).sort(), ["store.example/v1", "store.example/v2"]);
  assert.ok(index.routes.some(r => r.label === "GET /orders/new"));
  assert.equal(index.routes.find(r => r.label === "GET /orders/items").contractSource.file, "src/contract.ts");
  assert.ok(index.routes.find(r => r.handlers[0].label.endsWith(".details")).addressUnknown);
});

test("auth routes expand imported string enum members while dynamic paths stay unknown", async () => {
  const {graph}=await scanSource({
    "src/providers.ts":'export enum Identity { EXAMPLE="example", UNKNOWN=readEnv() }',
    "src/auth.controller.ts":`import {Controller,Get} from "@nestjs/common";
      import {Identity as Provider} from "./providers";
      @Controller(\`auth/\${Provider.EXAMPLE}\`)
      class AuthController {
        @Get() start() {}
        @Get("callback") callback() {}
        @Get(\`unknown/\${Provider.UNKNOWN}\`) unknown() {}
        @Get(\`runtime/\${process.env.NAME}\`) dynamic() {}
      }`,
  });
  assert.deepEqual(graph.nodes.filter(n=>n.type==="route").map(n=>n.label).sort(),["GET /auth/example","GET /auth/example/callback"]);
  assert.equal(graph.nodes.filter(n=>n.type==="unresolved_operation").length,2);
});
