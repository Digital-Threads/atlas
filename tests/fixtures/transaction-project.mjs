import {scanSource} from "./scan-source.mjs";

export const transactionProject=()=>scanSource({
  "src/policy.ts":`
    import {applyDecorators,Post as Submit,UseGuards,HttpCode} from "@nestjs/common";
    export const Guarded=(path:string)=>applyDecorators(Submit(path),UseGuards(OwnerGuard),HttpCode(202));
  `,
  "src/main.ts":`
    import {Controller as Api,Module as Feature,Injectable} from "@nestjs/common";
    import {Guarded} from "./policy";
    @Injectable() class PrismaService {}
    @Injectable() class Store {
      constructor(private prisma:PrismaService) {}
      save(){return this.prisma.product.create({data:{}});}
      create(){return this.save();}
      retry(){this.retry();return this.save();}
    }
    @Injectable() class Db {
      async startTransaction(cb:Function) {
        const handle=await this.driver.transaction();
        const tx=handle as unknown as Transaction;
        try {
          const result=await cb(tx);
          await handle.commit();
          return result;
        } catch(e) {
          await handle.rollback();
          throw e;
        }
      }
      async withTransaction(cb:Function) {
        const handle=await this.driver.transaction();
        await cb(other);
        await handle.commit();
      }
    }
    @Api("assets") class AssetsController {
      constructor(private db:Db,private store:Store) {}
      @Guarded("new") async update():Promise<Receipt> {
        return this.db.startTransaction(async tx=>{
          if(!tx) throw new Error("not connected");
          if(used) return {skipped:true};
          if(retrying) return this.store.retry();
          return this.store.create();
        });
      }
      @Guarded("other") async other() {
        return this.db.withTransaction(async tx=>{return this.store.create();});
      }
      @GrpcMethod("Assets") add():Receipt {
        if(!valid) throw new Error();
        return this.store.save();
      }
      @OnEvent("assets.changed") changed(){return this.store.save();}
    }
    @Api("extra") class ExtraController { @Get() list(){} }
    @Api("unused") class UnusedController { @Get() list(){} }
    @Feature({}) class ExtensionsModule {
      static register(){return {module:ExtensionsModule,controllers:[ExtraController]};}
      static never(){return {module:ExtensionsModule,controllers:[UnusedController]};}
    }
    const shared={controllers:[AssetsController]};
    @Feature({...shared,providers:[Db,Store,PrismaService],imports:[ExtensionsModule.register()]})
    export class AssetsModule {}
  `});
