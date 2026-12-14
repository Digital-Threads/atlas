import { mkdtemp, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { writeSources } from "./scan-source.mjs";

export async function contracts() {
  const dir = await mkdtemp(resolve(tmpdir(), "atlas-packages-"));
  const source = resolve(dir,"contract");
  const consumer = resolve(dir,"backend");
  const version = v => writeSources(source, {
    "package.json": JSON.stringify({ name: "@demo/client", version:v, main:"./src/index.ts" }),
    "src/index.ts": `import {pagesContract as pages} from "./domain";
      const c = initContract();
      export const apiContract = c.router({ content: pages });`,
    "src/domain.ts": `const c = initContract();
      export const pagesContract = c.router({
        list: { method: "GET", path: "/pages" }
      });`,
  });
  const declare = v => writeSources(consumer,{
    "package.json": JSON.stringify({ name:"backend", dependencies:{ "@nestjs/core":"11","@nestjs/common":"11","@demo/client":v } }),
    "src/main.ts": `import {Controller} from "@nestjs/common";
      import {apiContract as api} from "@demo/client";
      const contract = api.content;
      @Controller("public")
      export class PageController {
        @TsRestHandler(contract.list) list() { return []; }
      }`,
  });
  const install = v => writeFile(resolve(consumer,"package-lock.json"),JSON.stringify({
    lockfileVersion:3,packages:{"node_modules/@demo/client":{version:v}}
  }));
  await declare("1.0.0");
  await version("2.0.0");
  const workspace = resolve(dir,"atlas.workspace.yaml");
  const manifest = { version:1,id:"docs",environment:"local",projects:[
    {id:"backend",path:"backend"},{id:"contract",role:"contracts",path:"contract"},
  ] };
  await writeFile(workspace,JSON.stringify(manifest));
  return {workspace,version,declare,install,dir,manifest};
}
