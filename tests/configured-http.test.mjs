import assert from "node:assert/strict";
import { appendFile, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { buildRequestIndex, requestFlow, scanWorkspace } from "../dist/index.js";
import { configuredHttp } from "./fixtures/configured-http.mjs";

test("HTTP wrappers keep key and call evidence, only explicit environment bindings join a unique operation",async()=>{
  const {workspace,dir,manifest}=await configuredHttp();
  const run=async()=>{
    await writeFile(workspace,JSON.stringify(manifest));
    return scanWorkspace({workspace});
  };
  const {graph,outputPath}=await run();
  const links=graph.workspace.links;
  const link=links.find(l=>l.client==="config:events.origin");
  assert.equal(link.operation,"POST /pages");
  assert.equal(link.status,"linked");
  assert.equal(link.handler,"cms::method:PageController.save");
  assert.equal(link.site.startLine,14);
  assert.equal(link.configuration.file,"gateway/src/main.ts");
  assert.equal(link.configuration.startLine,12);
  assert.equal(link.configuration.variable,"EVENTS_URL");
  assert.equal(link.configuration.definition.file,"gateway/src/events.config.ts");
  assert.equal(link.configuration.definition.startLine,3);
  const tree=requestFlow(buildRequestIndex(graph),"gateway::route:GET:/gateway");
  assert.ok(tree.steps.some(s=>s.target===link.caller));
  assert.equal(tree.steps.filter(s=>s.remote?.id===link.id && s.target===link.handler).length,1);
  for (const [name,project] of [["SERVICE_URL","archive"],["NEST_URL","catalog"]]) {
    const calls=links.filter(l=>l.client==="env:"+name && l.reason!=="dynamic_path");
    assert.equal(calls.length,1);
    assert.equal(calls[0].operation,"GET /pages");
    assert.equal(calls[0].handler,project+"::method:PageController.local");
  }
  assert.equal(links.filter(l=>l.source==="gateway").length,5);
  const dynamic=links.find(l=>l.reason==="dynamic_path");
  assert.equal(dynamic.operation,"GET …");
  assert.equal(dynamic.handler,undefined);
  assert.ok(!graph.nodes.some(n=>n.type==="external_api" && /AUTH_TOKEN|OTHER|decoy|wrong/.test(n.id)));
  for (const name of ["graph.json","viewer/flow-data.js","viewer/catalog-data.js"]) {
    assert.doesNotMatch(await readFile(resolve(outputPath,name),"utf8"),/TOP_PRIVATE|SECRET_ORIGIN|URL_PRIVATE|QUERY_PRIVATE/);
  }
  const again=await run();
  assert.equal(again.graph.workspace.revision,graph.workspace.revision);
  manifest.environment="stage";
  const stage=(await run()).graph.workspace.links;
  assert.equal(stage.find(l=>l.id===link.id).reason,"missing_handler");
  assert.equal(stage.find(l=>l.client==="env:NEST_URL" && l.operation==="GET /pages").reason,"missing_binding");
  assert.ok(!stage.some(l=>l.handler));
  manifest.environment="local";
  await appendFile(resolve(dir,"cms/src/main.ts"),'\n@Controller("pages") class OtherController { @Post() send() {} }');
  const ambiguous=(await run()).graph.workspace.links.find(l=>l.id===link.id);
  assert.equal(ambiguous.status,"ambiguous");
  assert.equal(ambiguous.candidates.length,2);
  assert.equal(ambiguous.handler,undefined);
});
