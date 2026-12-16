import {mkdtemp,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {writeSources} from "./scan-source.mjs";

export async function serviceHttp(){
  const root=await mkdtemp(resolve(tmpdir(),"atlas-service-http-"));
  const workspace=resolve(root,"atlas.workspace.yaml");
  const manifest={version:1,id:"tools",environment:"local",
    projects:["sender","backend","content"].map(id=>({id,path:id})),
    bindings:[
      {from:"sender/main",client:"config:events.callback",protocol:"http",target:"backend/worker",basePath:"/v1/import/ready",environment:"local"},
      {from:"sender/main",client:"env:CONTENT",protocol:"http",target:"content/main",environment:"local"},
      {from:"sender/main",client:"logs.invalid",protocol:"http",external:"logger",environment:"local"},
    ]};
  const save=()=>writeFile(workspace,JSON.stringify(manifest));
  await save();
  await writeSources(resolve(root,"sender"),{
    "src/main.ts":`import {ConfigService} from "@nestjs/config";
import {Controller, Get, Module} from "@nestjs/common";
@Controller("jobs")
class SenderController {
  constructor(private readonly cfg:ConfigService){}
  @Get() run(){
    return this.send({url:this.cfg.get("events.callback"),method:"POST",body:"private"});
  }
  async send(options:any) {
    const {url,method,body}=options;
    return fetch(url,{method,body});
  }
  wrong(){
    const root=this.cfg.get("events.callback");
    return fetch(root+"/extra",{method:"POST"});
  }
  dynamic(id:string){return fetch(\`\${this.cfg.get("events.callback")}/\${id}\`);}
  content(){return fetch(process.env.CONTENT+"/api/posts");}
  record(id:string){return fetch(\`https://logs.invalid/\${id}\`);}
  unrelated(){return this.other({url:process.env.DECOY,method:"POST"});}
  other(options:any){
    const {url,method}=options;
    return run((url:string)=>fetch(url,{method}));
  }
  override(options:any){
    const {url,method}=options;
    return fetch(url,{method,...options});
  }
  ignored(){return this.override({url:process.env.UNSAFE,method:"POST"});}
}
@Module({controllers:[SenderController]}) class SenderModule {}
async function bootstrap(){const app=await NestFactory.create(SenderModule);}`,
  });
  await writeSources(resolve(root,"backend"),{
    "apps/worker/src/main.ts":`import {Controller, Post, Module} from "@nestjs/common";
@Controller("import")
class ReceiverController {
  @Post("ready") complete(){}
}
@Module({controllers:[ReceiverController]}) class WorkerModule {}
async function bootstrap(){
  const app=await NestFactory.create(WorkerModule);
  app.setGlobalPrefix("v1");
}`,
    "apps/worker/src/alternate.ts":`@Module({}) class OtherModule {}
async function alternate(){const second=await NestFactory.create(OtherModule);}`,
  });
  await writeSources(resolve(root,"content"),{
    "package.json":JSON.stringify({name:"content",dependencies:{payload:"3","@payloadcms/next":"3"}}),
    "tsconfig.json":JSON.stringify({compilerOptions:{paths:{"@payload-config":["./src/payload.config.ts"]}}}),
    "src/app/(cms)/api/[...slug]/route.ts":`import config from "@payload-config";
import {REST_GET} from "@payloadcms/next/routes";
export const GET=REST_GET(config);`,
    "src/payload.config.ts":`import {buildConfig} from "payload";
import {Posts as Articles} from "./collections/Posts";
export default buildConfig({collections:[Articles]});`,
    "src/collections/Posts.ts":'export const Posts={slug:"posts",fields:[]};',
  });
  return {root,manifest,workspace,save};
}
