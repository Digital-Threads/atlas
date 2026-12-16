import {mkdir,readFile,writeFile} from "node:fs/promises";
import {resolve} from "node:path";
import {combined} from "./combined.mjs";

export async function versions(dir) {
  const system=await combined(dir);
  const pkg=resolve(system.dir,"gateway/node_modules/catalog-proto");
  const checkout=resolve(system.dir,"contract");
  const schema=await readFile(resolve(checkout,"catalog.proto"),"utf8");
  const release=async(root,version,source)=>{
    await mkdir(root,{recursive:true});
    await writeFile(resolve(root,"package.json"),JSON.stringify({name:"catalog-proto",version}));
    await writeFile(resolve(root,"catalog.proto"),source);
  };
  await release(pkg,"1.0.0",schema);
  await release(checkout,"2.0.0",schema.replace("service Catalog {","service Catalog { rpc Detail(Empty) returns (Page);"));
  return {...system,release,checkout,pkg,schema};
}
