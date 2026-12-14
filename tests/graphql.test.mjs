import assert from "node:assert/strict";
import test from "node:test";
import { buildRequestIndex, matchRequestRoutes, requestFlow, GraphQuery } from "../dist/index.js";
import { smallCases } from "./fixtures/analyzer-cases.mjs";
import { scanSource } from "./fixtures/scan-source.mjs";

test("GraphQL fields use public names and do not inflate the HTTP catalog", async () => {
  const { graph } = await scanSource(smallCases.extensions);
  const index = buildRequestIndex(graph);
  assert.deepEqual(graph.nodes.filter(n => n.type === "graphql_operation").map(n => n.label).sort(),
    ["Mutation save", "Query list", "Subscription changed"]);
  assert.equal(new GraphQuery(graph).findRoutes().length, 1);
  const item = matchRequestRoutes(index, "EntryResolver.write").related[0];
  const result = requestFlow(index, item.id);
  assert.equal(result.steps[0].label, "Mutation save");
  assert.equal(result.steps[1].evidence[0].lines[0], 5);
});

test("a shared GraphQL field resolves to the service in the selected application", async () => {
  const files = {};
  for (const id of ["retail", "admin"]) {
    files["apps/" + id + "/main.ts"] = `import {Resolver, Query} from "@nestjs/graphql";
import {Injectable, Module} from "@nestjs/common";
@Injectable() class DataService { get() { return fetch("https://` + id + `.invalid/users"); } }
@Resolver() class UserResolver {
 constructor(private data: DataService) {}
 @Query(() => String, {name: "users"}) list() { return this.data.get(); }
}
@Module({providers: [UserResolver, DataService]}) class AppModule {}
async function bootstrap() { const app = await NestFactory.create(AppModule); }`;
  }
  const index = buildRequestIndex((await scanSource(files)).graph);
  const matches = matchRequestRoutes(index, "Query users").exact;
  assert.equal(matches.length, 2);
  for (const item of matches) assert.equal(requestFlow(index, item.id).steps.at(-1).label, item.app.name + ".invalid");
});
