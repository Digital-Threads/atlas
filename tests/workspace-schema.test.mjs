import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import test from "node:test";
import {scanWorkspace,buildRequestIndex,requestFlow} from "../dist/index.js";
import {schemaClient} from "./fixtures/schema-client.mjs";

test("W05 · GraphQL binds by endpoint, operation type and schema field, never alias or document name",async()=>{
  const {workspace,manifest,binding,client,gateway,resolver,target}=await schemaClient();
  const scan=async()=>{
    await writeFile(workspace,JSON.stringify(manifest));
    return (await scanWorkspace({workspace})).graph;
  };
  const graph=await scan();
  const links=graph.workspace.links.filter(l=>l.source==="gateway");
  assert.equal(links.length,5);
  const byMethod=key=>links.find(l=>l.caller.endsWith("."+key));
  const read=byMethod("card");
  assert.equal(read.operation,"Query.product");
  assert.equal(read.protocol,"graphql");
  assert.equal(read.handler,"catalog::method:CatalogResolver.find");
  assert.equal(read.entry,"catalog::graphql_operation:Query:product");
  assert.deepEqual([read.site.startLine,read.server.startLine],[6,5]);
  assert.equal(byMethod("save").handler,"catalog::method:CatalogResolver.update");
  assert.equal(byMethod("wrong").reason,"endpoint_mismatch");
  for (const name of ["unknown","missing"]) {
    assert.equal(byMethod(name).reason,"unknown_operation");
    assert.equal(byMethod(name).handler,undefined);
  }
  assert.ok(!JSON.stringify(graph).includes("must-never-be-stored"));
  const flow=requestFlow(buildRequestIndex(graph),"gateway::route:GET:/shop");
  assert.equal(flow.steps.at(-1).target,read.handler);
  assert.equal(flow.steps.at(-1).remote.operation,"Query.product");
  binding.target="archive/main";
  assert.equal((await scan()).workspace.links.find(l=>l.caller===read.caller).handler,"archive::method:CatalogResolver.find");
  binding.target="catalog/main";
  await writeFile(target,resolver+`
@Resolver() class OtherResolver { @Query("product") detail() {return "second";} }`);
  const ambiguous=(await scan()).workspace.links.find(l=>l.caller===read.caller);
  assert.equal(ambiguous.status,"ambiguous");
  assert.equal(ambiguous.handler,undefined);
  assert.equal(ambiguous.candidates.length,2);
  await writeFile(target,resolver);
  await writeFile(gateway,client.replace("card: product(id: 1) { name }","...Card").replace(" mutation Write"," fragment Card on Query { product {name} } mutation Write"));
  assert.equal((await scan()).workspace.links.find(l=>l.caller===read.caller).handler,read.handler);
  manifest.environment="preview";
  binding.environment="local";
  assert.ok((await scan()).workspace.links.every(l=>!l.handler));
});
