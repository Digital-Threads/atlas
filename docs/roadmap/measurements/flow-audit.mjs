/**
 * Compare the scanner with actual calls inside a tiny, isolated controller.
 * Usage after build: node docs/roadmap/measurements/flow-audit.mjs
 * Or pass the absolute path to a trusted installed package's dist/index.js.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { testDirectory } from "../../../tests/temp.mjs";

const entry = process.argv[2] ? resolve(process.argv[2]) :
  fileURLToPath(new URL("../../../dist/index.js", import.meta.url));
const { requestFlow } = await import(pathToFileURL(entry).href);
const cli = resolve(dirname(entry), "cli/index.js");
const dir = testDirectory("atlas-flow-audit-");
const cases = {
  direct: "return this.orders.count()",
  alias: "const svc=this.orders; return svc.count()",
  destructure: "const {orders}=this; return orders.count()",
  index: 'return this.orders["count"]()',
  optional: "return this.orders?.count()",
  bound: "const invoke=this.orders.count.bind(this.orders);return invoke()",
  parallel: "return Promise.all([this.orders.count(),this.orders.list()])",
  never: "const f=()=>this.orders.remove();return this.orders.count()",
  early: "return this.orders.count();this.orders.remove()",
  branch: "if (false) {this.orders.remove()} return this.orders.count()",
  call: "return this.orders.count.call(this.orders)",
  local: "const f=()=>this.orders.count();return f()",
};
const methods = Object.entries(cases).map(([name, body]) =>
  `  @Get("${name}") ${name === "parallel" ? "async " : ""}${name}(){${body}}`
).join("\n");
const service = `class OrdersService {
  list(){return ["order"]}
  count(){return this.list().length}
  remove(){throw new Error("should never be reached")}
}`;

writeFileSync(resolve(dir, "package.json"), JSON.stringify({
  name: "orders", dependencies: { "@nestjs/common": "11", "@nestjs/core": "11" },
}));
writeFileSync(resolve(dir, "main.ts"), `import {Controller,Get,Injectable,Module} from "@nestjs/common";
@Injectable()
export ${service}
@Controller("orders")
export class OrdersController {
  constructor(private readonly orders:OrdersService){}
${methods}
}
@Module({controllers:[OrdersController],providers:[OrdersService]})
export class OrdersModule{}
`);
execFileSync(process.execPath, [cli, "scan"], { cwd: dir, encoding: "utf8" });
const raw = readFileSync(resolve(dir, ".atlas/viewer/flow-data.js"), "utf8");
const data = JSON.parse(raw.replace(/^window\.__ATLAS_FLOW__=/, "").trim().replace(/;$/, ""));

// Run only the hard-coded sample bodies above. No project files are executed.
const js = `export ${service}
export class OrdersController {
  constructor(orders){this.orders=orders}
${methods.replace(/@Get\("\w+"\) /g, "")}
}`;
const { OrdersService, OrdersController } = await import("data:text/javascript," + encodeURIComponent(js));
const rows = [];
for (const name of Object.keys(cases)) {
  const route = data.routes.find(r => r.label === "GET /orders/" + name);
  if (!route) throw new Error("Missing route " + name);
  const calls = [];
  const orders = new OrdersService();
  for (const key of ["count", "list", "remove"]) {
    const original = orders[key];
    orders[key] = function (...args) {
      calls.push(key);
      return original.apply(this, args);
    };
  }
  await new OrdersController(orders)[name]();
  const flow = requestFlow(data, route.id);
  const shown = flow.steps.slice(2).map(step => step.label);
  rows.push({ name, runtime: calls.join(", "), shown: shown.join(", "), status: flow.status,
    warnings: flow.warnings.join(", ") });
}
console.table(rows);
