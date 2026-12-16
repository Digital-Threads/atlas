import {mkdtemp} from "node:fs/promises";
import {tmpdir} from "node:os";
import {resolve} from "node:path";
import {discoverProjects,scanWorkspace} from "../../dist/index.js";
import {writeSources} from "./scan-source.mjs";

export async function linkSetup() {
  const root=await mkdtemp(resolve(tmpdir(),"atlas-bindings-"));
  await writeSources(resolve(root,"orders"),{
    "src/main.ts":`import { Controller, Post, Module } from "@nestjs/common";
@Controller("hooks") class OrderController { @Post("ready") done(){} }
@Module({controllers:[OrderController]}) class OrderModule {}
async function boot(){const app=await NestFactory.create(OrderModule);}`,
  });
  await writeSources(resolve(root,"sender"),{
    ".github/workflows/release.yml":`name: Ship
on: push
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - run: |
          sed -i -e "s|^ORDER_URL\\\\s*=.*|ORDER_URL=https://hidden.host.local/hooks/ready|" example
          echo SHOULD_STAY_PRIVATE
`,
    "src/main.ts":`import { Controller, Get, Module } from "@nestjs/common";
@Controller("send") class Sender {
  @Get() send(){return fetch(process.env.ORDER_URL,{method:"POST"});}
  wrong(){return fetch(process.env.ORDER_URL+"/extra",{method:"POST"});}
  first(){return fetch("https://partner.example.org/events");}
  second(id:string){return fetch(\`https://partner.example.org/\${id}\`);}
  internal(){return fetch("https://orders.internal/users");}
}
@Module({controllers:[Sender]}) class SenderModule {}
async function boot(){const app=await NestFactory.create(SenderModule);}`,
  });
  const members=await discoverProjects(root);
  const run=(projects=members,opts={})=>scanWorkspace({directory:root,projects,discovered:members.length,...opts});
  return {root,members,run};
}
