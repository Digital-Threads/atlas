import {mkdtemp,writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {tmpdir} from "node:os";
import {scanWorkspace,discoverProjects} from "../../dist/index.js";
import {writeSources} from "./scan-source.mjs";

async function discover(directory,ignore) {
  const projects=await discoverProjects(directory);
  return scanWorkspace({directory,projects,discovered:projects.length,ignore});
}
const proto='syntax = "proto3"; package books.v1; service BooksService { rpc List(Empty) returns (Books); }';
const pkg=JSON.stringify({name:"@demo/contracts",version:"1.0.0"});
const api=JSON.stringify({name:"app",dependencies:{"@nestjs/common":"11","@nestjs/core":"11","@demo/contracts":"1.0.0"}});
const receiver=`
  import {Controller,Module} from "@nestjs/common";
  import {Transport} from "@nestjs/microservices";
  import {NestFactory} from "@nestjs/core";
  import {BooksServiceControllerMethods} from "@sdk/books";
  @Controller() @BooksServiceControllerMethods() class BooksController { list(){return []} }
  @Module({controllers:[BooksController]}) class LibraryModule {}
  async function boot(){
    const app=await NestFactory.create(LibraryModule);
    app.connectMicroservice({transport:Transport.GRPC,options:{package:["books.v1"]}});
  }`;
async function cross(){
  const root=await mkdtemp(resolve(tmpdir(),"atlas-discovery-grpc-"));
  await writeSources(resolve(root,"contracts"),{"package.json":pkg,"proto/books.proto":proto});
  await writeSources(resolve(root,"app"),{
    "package.json":api,"node_modules/@demo/contracts/package.json":pkg,
    "node_modules/@demo/contracts/proto/books.proto":proto,
    "apps/library/src/main.ts":receiver,
    "apps/web/src/main.ts":`
    import {Controller,Get,Inject,Module} from "@nestjs/common";
    import {NestFactory} from "@nestjs/core";
    import {BOOKS_SERVICE_NAME as BOOKS} from "@sdk/books";
    @Controller("books") class WebController {
      constructor(@Inject("books.v1") private client:ClientGrpc){}
      @Get() home(){const books=this.client.getService(BOOKS);return books.list({})}
    }
    @Module({controllers:[WebController]}) class WebModule {}
    async function boot(){const app=await NestFactory.create(WebModule)}`,
  });
  return root;
}

async function installFactoryFixture(root) {
  await writeFile(resolve(root,"app/apps/library/src/main.ts"),"");
  await writeSources(resolve(root,"service"),{
    "package.json":JSON.stringify({name:"service",dependencies:{"@grpc/grpc-js":"1","@demo/contracts":"0.8.0"}}),
    "node_modules/@demo/contracts/package.json":pkg.replace("1.0.0","0.8.0"),
    "node_modules/@demo/contracts/proto/books.proto":proto,
    "boot.ts":'import {books,handlers} from "./handlers";import {Books} from "./books";const impl=new Books();export const services=[{definition:books,implementation:handlers(impl)}];',
    "books.ts":"export class Books {all(){return []}}",
    "handlers.ts":'import {BooksServiceService} from "./pb";export const books=BooksServiceService;import {unary} from "./grpc";export function handlers(s:Books){return {list:unary(ctx,"BooksService/List",()=>s.all()),invalid:unary(ctx,"Other/Invalid",()=>s.all())}}',
  });
}

export {discover,cross,receiver,proto,installFactoryFixture};
