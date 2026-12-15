export const methodFiles={
  "package.json":JSON.stringify({name:"shop",dependencies:{"@nestjs/common":"11","@nestjs/core":"11","account-sdk":"2"}}),
  "src/api.ts":`import {Controller,Get} from "@nestjs/common";
import { LoggerService } from "account-sdk";
import { Reader as Store, Catalog } from "./library";
import { Port } from "./port";
import {Contract} from "./contract";
import {MissingService} from "./missing";

@Controller("demo")
export class DemoController {
  constructor(private readonly reader:Store, private readonly log:LoggerService,
    private readonly port:Port, private readonly contract:Contract,
    private readonly missing:MissingService, private readonly catalog:Catalog){}
  @Get("one") read() { return this.reader.read(); }
  @Get("external") external() { return this.log.send(); }
  @Get("port") lookup() { return this.port.lookup(); }
  @Get("contract") run() { return this.contract.run(); }
  @Get("missing") broken() { return this.missing.send(); }
  @Get("base") base() { return this.catalog.search(); }
}`,
  "src/port.ts":"export abstract class Port { abstract lookup(): string; }",
  "src/contract.ts":"export interface Contract { run():string; }",
  "src/reader.ts":`export class Reader { read() {return this.load();} load(){return "local";} }
export default Reader;`,
  "src/library.ts":'export * from "./reader"; export {ItemCatalog as Catalog} from "./catalog";',
  "src/catalog.ts":'class Base { search(){return "found"} } export class ItemCatalog extends Base {}',
  "src/other.ts":`@Injectable() export class LoggerService { send(){return "wrong";} }
@Injectable() export class MissingService { send(){return "wrong";} }
@Injectable() export class Contract { run(){return "wrong";} }
@Injectable() export class Store { read(){return "wrong";} }`,
  "src/data.ts":'export class LocalAdapter {lookup(){return "bound";}}',
  "src/app.module.ts":`import { DemoController } from "./api";
import { Port as ReadToken } from "./port";
import { LocalAdapter as Local } from "./data";
@Module({
 controllers:[DemoController],
 providers:[{provide:ReadToken,useClass:Local}]
}) export class MainModule {}`,
};
