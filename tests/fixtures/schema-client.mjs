import {writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {combined} from "./combined.mjs";

export async function schemaClient(dir) {
  const result=await combined(dir);
  const {workspace,manifest}=result;
  const gateway=resolve(result.dir,"gateway/src/main.ts");
  const target=resolve(result.dir,"catalog/src/main.ts");
  const client=`import {Controller,Get} from "@nestjs/common";
const document = "query Random { card: product(id: 1) { name } } mutation Write { product { id } }";
@Controller("shop")
class ShopController {
  @Get() card() {
    return fetch("https://store.invalid/graphql", {
      method:"POST", body:JSON.stringify({query:document,operationName:"Random",variables:{token:"must-never-be-stored"}})
    });
  }
  @Get("update") save() { return axios.post("https://store.invalid/graphql",{query:document,operationName:"Write"}); }
  @Get("dynamic") unknown(text:string) { return axios.post("https://store.invalid/graphql",{query:text}); }
  @Get("ambiguous") missing() { return axios.post("https://store.invalid/graphql",{query:document}); }
  @Get("wrong") wrong() { return axios.post("https://store.invalid/another",{query:"{ product { id } }"}); }
}`;
  const resolver=`import {Resolver,Query,Mutation} from "@nestjs/graphql";
@Resolver()
export class CatalogResolver {
  @Query(() => String, {name:"product"})
  find() { return "ok"; }
  @Mutation(() => String, {name:"product"})
  update() { return "ok"; }
}`;
  await writeFile(gateway,client);
  await writeFile(target,resolver);
  await writeFile(resolve(result.dir,"archive/src/main.ts"),resolver);
  const binding={from:"gateway/main",protocol:"graphql",client:"store.invalid",path:"/graphql",target:"catalog/main"};
  manifest.bindings=[binding];
  await writeFile(workspace,JSON.stringify(manifest));
  return {...result,client,resolver,binding,gateway,target};
}
