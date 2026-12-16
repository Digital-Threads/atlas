import { writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { buildRequestIndex, requestFlow, scanWorkspace } from "../../dist/index.js";
import { largeWorkspace } from "../fixtures/large-workspace.mjs";
import { readCatalog } from "../fixtures/offline.mjs";
import { scanSource } from "../fixtures/scan-source.mjs";

const routes=["linear","fan"];
export const routeId=name=>"route:GET:/work/"+name;

export async function prepare(multi){
  const methods=Array.from({length:38},(_,i)=>"step"+i+"() { return "+(i===37?"42":"this.step"+(i+1)+"()")+"; }");
  const calls=methods.map((_,i)=>"this.end"+i+"();");
  const source=`import {Controller, Get} from "@nestjs/common";
@Controller("work")
export class RequestController {
  @Get("linear") linear() { return this.step0(); }
  @Get("fan") fan() {
    #{calls}
  }
  #{methods}
  #{ends}
}`.replace("#{calls}",calls.join("\n")).replace("#{methods}",methods.join("\n")).replace("#{ends}",calls.map((_,i)=>"end"+i+"() { return "+i+"; }").join("\n"));
  const fixture=multi ? await largeWorkspace() : undefined;
  const {graph,outputPath}=multi ? await scanWorkspace(fixture) : await scanSource({"src/main.ts":source});
  const catalog=await readCatalog(outputPath), base=catalog.nodes.length;
  const projects=graph.workspace?.projects.map(p=>p.id)??[];
  if(multi) assert.equal(projects.length,6);
  else for (const name of routes) assert.equal(requestFlow(buildRequestIndex(graph),routeId(name)).steps.length,40);
  const count=multi?40000:5000;
  for(let i=base;i<count;i++){
    const project=projects[i%6],label="SampleService"+i;
    catalog.nodes.push({id:"service:"+i,label,name:label,file:"src/"+label+".ts",type:"service",project});
  }
  const extra=count-base;
  for(let i=catalog.edges.length;i<(multi?100000:10000);i++){
    const from=base+(i%extra),to=base+(i+1+Math.floor(i/extra)*13)%extra;
    catalog.edges.push({id:"link-"+i,type:"depends_on",from:"service:"+from,to:"service:"+to});
  }
  const dir=resolve(outputPath,"viewer");
  await writeFile(resolve(dir,"catalog-data.js"),"window.__ATLAS_CATALOG__=JSON.parse("+JSON.stringify(JSON.stringify(catalog))+");");
  return {dir,count,services:fixture?.services};
}
