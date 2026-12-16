import assert from "node:assert/strict";
import test from "node:test";
import { buildCatalog, fileContext, folderContents, indexCatalog, parentFolder } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";

test("A33 an import does not make an unrelated route a consumer of this file",async()=>{
  const {graph}=await scanSource({
    "src/widget.service.ts":`import {Injectable} from "@nestjs/common";
@Injectable() export class WidgetService { load(){} }`,
    "src/caller.ts":`import {Controller, Get} from "@nestjs/common";
import {WidgetService} from "./widget.service";
@Controller("linked") export class CallerController {
  constructor(private readonly service:WidgetService){}
  @Get() run(){return this.service.load();}
}`,
    "src/unrelated.ts":`import {Controller, Get} from "@nestjs/common";
import {WidgetService} from "./widget.service";
@Controller("other") export class UnrelatedController { @Get() ping(){return "ok";} }`,
  });
  const catalog=indexCatalog(buildCatalog(graph));
  const file=catalog.nodes.get("file:src/widget.service.ts");
  const folder=parentFolder(catalog,file);
  assert.equal(folder.id,"folder:src");
  assert.equal(folderContents(catalog,folder).length,3);
  const view=fileContext(catalog,file);
  assert.equal(view.importers.length,2);
  assert.equal(view.methods.length,1);
  assert.deepEqual(view.callers.map(c=>c.lines),[[5]]);
  assert.deepEqual(view.processes.map(p=>p.label),["GET /linked"]);
});
