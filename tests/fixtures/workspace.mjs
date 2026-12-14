// Six independent repositories. No credentials, remote calls, or package installation.
export const roots = {
  gateway: {
    "src/main.ts": `import {Controller, Get} from "@nestjs/common";
@Controller("pages")
export class PageController {
  constructor(private readonly client: ClientGrpc) {}
  @Get() list() {
    const rpc = this.client.getService<Catalog>("Catalog");
    return rpc.list({});
  }
  @Get("cms") content() { return fetch("https://cms.invalid/pages"); }
  @Get("refresh") refresh() { return "ok"; }
}`,
    "package-lock.json": '{"lockfileVersion":3,"packages":{"node_modules/catalog-proto":{"version":"1.0.0"}}}',
  },
  contract: {
    "catalog.proto": `syntax = "proto3";
package shop.v1;
service Catalog { rpc List(Empty) returns (Page); }
message Empty {}
message Page { string title = 1; }`,
    "package.json": '{"name":"catalog-proto","version":"1.0.0"}',
  },
  catalog: {
    "src/main.ts": `import {Controller, Get} from "@nestjs/common";
import {GrpcMethod} from "@nestjs/microservices";
@Controller("pages")
export class PageController {
  @GrpcMethod("Catalog", "List")
  list() { return { title: "item" }; }
  @Get() local() { return this.list(); }
}`,
  },
  archive: {
    "src/main.ts": `import {Controller, Get} from "@nestjs/common";
import {GrpcMethod} from "@nestjs/microservices";
@Controller("pages")
export class PageController {
  @GrpcMethod("Archive", "List")
  list() { return { title: "archived" }; }
  @Get() local() { return this.list(); }
}`,
  },
  cms: {
    "src/main.ts": `import {Controller, Get, Post} from "@nestjs/common";
@Controller("pages")
export class PageController {
  @Get() content() { return []; }
  @Post() save() { return fetch("https://gateway.invalid/pages/refresh"); }
}`,
  },
  events: {
    "src/main.ts": `import {Controller} from "@nestjs/common";
import {EventPattern} from "@nestjs/microservices";
@Controller()
export class MailConsumer {
  @EventPattern("page.created") send() {}
}
@Controller()
export class AuditConsumer {
  @EventPattern("page.created") log() {}
}`,
    "channels.json": JSON.stringify({
      outbox: "catalog.pages", topic: "page.created", publisher: "forwarder",
      subscribers: [{ group: "mail", replicas: 2, handler: "MailConsumer.send" },
        { group: "audit", replicas: 1, handler: "AuditConsumer.log" }],
      external: { transport: "nats", subject: "page.*", service: "analytics" },
    }),
  },
};

// These are expected answers for future workspace queries, not discovered edges.
export const expected = {
  R29: { distinct: ["gateway", "catalog", "archive", "cms"], local: "GET /pages", reject: ["duplicate-root", "duplicate-id"] },
  R30: { version: "1.0.0", changed: "2.0.0", missing: "Catalog.List" },
  R31: { calls: [["gateway", "cms", "/pages"], ["cms", "gateway", "/pages/refresh"]], forbid: ["archive"] },
  R32: { path: [["gateway", "src/main.ts", 7], ["contract", "catalog.proto", 3], ["catalog", "src/main.ts", 6]],
    forbid: ["archive"], withoutCatalog: "unresolved" },
  R33: { deliveries: 2, replicas: 3, forbid: ["analytics", "page.updated", "test.page.created"] },
  R34: { missingOptional: "partial", unscopedEvent: "ambiguous" },
  R35: { returnTo: "gateway", selection: "GET /pages", fault: "missing implementation" },
  R36: { field: "Page.title", contractConsumers: ["gateway"], topicConsumers: ["mail", "audit"] },
  R37: { absent: "catalog", forbidStaleEdges: true, onFailure: "preserve previous snapshot" },
  R38: { projects: 6, networkRequests: 0, fullPilotRequired: true },
};
