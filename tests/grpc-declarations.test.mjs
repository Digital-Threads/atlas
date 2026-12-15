import assert from "node:assert/strict";
import { mkdir, readFile, symlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { checkWorkspace, scanWorkspace } from "../dist/index.js";
import { combined } from "./fixtures/combined.mjs";

const path="gen/catalog.ts";
const declaration='export const CATALOG_SERVICE_NAME = "Catalog";';
const contents=[
  "export const OTHER_VALUE = 'unrelated-private-value';",declaration,
  'export const OTHER_SERVICE_NAME = "UnrelatedService";',
  '@Controller("hidden") class PrivateController { @Get() hidden(){} }',
].join("\n");

async function setup() {
  const {dir,workspace,manifest}=await combined();
  for (const id of ["gateway","catalog"]) {
    const root=resolve(dir,id);
    await mkdir(resolve(root,"gen"));
    await writeFile(resolve(root,".gitignore"),"gen/\n");
    await writeFile(resolve(root,"tsconfig.json"),JSON.stringify({
      compilerOptions:{baseUrl:".",paths:{"@rpc/*":["gen/*"]},experimentalDecorators:true},
    }));
    await writeFile(resolve(root,path),contents);
    await writeFile(resolve(root,"gen/other.ts"),declaration.replace('Catalog','Different'));
    const file=resolve(root,"src/main.ts");
    await writeFile(file,'import { CATALOG_SERVICE_NAME as RPC } from "@rpc/catalog";\n'+
      (await readFile(file,"utf8")).replace('"Catalog"','RPC'));
  }
  const select=(id,paths)=>{manifest.projects.find(p=>p.id===id).grpcDeclarations=paths};
  const save=()=>writeFile(workspace,JSON.stringify(manifest));
  const scan=async()=>{
    await save();
    const result=await scanWorkspace({workspace});
    const rpc=result.graph.workspace.links.find(l=>l.protocol==="grpc");
    return {...result,rpc};
  };
  return {dir,workspace,select,save,scan};
}

test("only explicitly named ignored modules resolve gRPC constants, with provenance and cache invalidation",async()=>{
  const {dir,select,scan}=await setup();
  const first=await scan();
  assert.equal(first.rpc.reason,"unknown_service");
  select("gateway",["gen/other.ts"]);
  assert.equal((await scan()).rpc.reason,"unknown_service");
  select("gateway",[path,"gen/other.ts"]);
  assert.equal((await scan()).rpc.reason,"missing_handler");
  select("catalog",[path]);
  const {rpc,graph,metadata}=await scan();
  assert.equal(rpc.handler,"catalog::method:PageController.list");
  assert.deepEqual(rpc.serviceDeclaration,{name:"CATALOG_SERVICE_NAME",service:"Catalog",file:"gateway/"+path,startLine:2});
  assert.equal(rpc.handlerDeclaration.file,"catalog/"+path);
  assert.equal(metadata.filesScanned,first.metadata.filesScanned);
  assert.equal(graph.nodes.some(n=>n.file?.includes("/gen/")),false);
  assert.doesNotMatch(JSON.stringify(graph),/unrelated-private-value|PrivateController|UnrelatedService/);
  assert.equal((await scan()).metadata.cacheHit,true);
  await writeFile(resolve(dir,"gateway",path),declaration.replace("Catalog","Different"));
  const changed=await scan();
  assert.equal(changed.metadata.cacheHit,false);
  assert.equal(changed.rpc.reason,"missing_contract");
  assert.equal(changed.rpc.handler,undefined);
  await writeFile(resolve(dir,"gateway",path),contents);
  assert.equal((await scan()).rpc.handler,rpc.handler);
  select("gateway",undefined);
  assert.equal((await scan()).rpc.reason,"unknown_service");
});

test("type-only imports, shadowed names and invalid declarations do not prove a service",async()=>{
  const {dir,select,scan,save,workspace}=await setup();
  select("gateway",[path]);
  select("catalog",[path]);
  const file=resolve(dir,"gateway/src/main.ts");
  const code=await readFile(file,"utf8");
  for (const update of [code.replace("import {","import type {"),code.replace("list() {","list(RPC:string) {")]) {
    await writeFile(file,update);
    assert.equal((await scan()).rpc.reason,"unknown_service");
  }
  await save();
  for (const text of [declaration+"\n"+declaration,declaration.replace('"Catalog"',"getName()"),declaration.replace("const","let")]) {
    await writeFile(resolve(dir,"gateway",path),text);
    assert.equal((await checkWorkspace(workspace)).status,"invalid");
  }
});

test("grpcDeclarations forbids traversals, links, general source files, output folders and CLI exclusions",async()=>{
  const {dir,workspace,select,save}=await setup();
  const root=resolve(dir,"gateway");
  await writeFile(resolve(root,".gitignore"),"gen/\nnode_modules/\n");
  await mkdir(resolve(root,"node_modules"));
  await writeFile(resolve(root,"node_modules/extra.ts"),declaration);
  const rejected=["../catalog/gen/catalog.ts","gen/../gen/catalog.ts","gen/*.ts","src/main.ts","node_modules/extra.ts","gen/missing.ts"];
  if (process.platform!=="win32") {
    await symlink(resolve(root,path),resolve(root,"gen/link.ts"));
    await symlink(resolve(dir,"catalog/gen"),resolve(root,"gen/linked"),"dir");
    rejected.push("gen/link.ts","gen/linked/catalog.ts");
  }
  for (const value of rejected) {
    select("gateway",[value]);
    await save();
    assert.equal((await checkWorkspace(workspace)).status,"invalid",value);
  }
  select("gateway",[path]);
  await save();
  await assert.rejects(scanWorkspace({workspace,ignore:["gen/"]}),/invalid-grpc-declaration/);
});
