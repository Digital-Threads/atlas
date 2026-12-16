import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import {ts} from "ts-morph";

type Locked = {version?:string; bun?:boolean; conflict?:boolean; staleNpm?:string};
export type WorkspaceLocks = Map<string,Record<string,Locked>>;

// Only project-root dependencies can supply workspace contracts. Keep registry
// URLs, integrity values, scripts and other lockfile data out of the graph.
export async function directLocks(root:string,files:Set<string>,invalid:(file:string)=>void) {
  const result:Record<string,Locked>=Object.create(null);
  const json=async(file:string)=>{
    if (!files.has(file)) return;
    try {
      const text=await readFile(resolve(root,file),"utf8");
      if(file!=="bun.lock")return JSON.parse(text);
      const {config,error}=ts.parseConfigFileTextToJson(file,text);
      if (!error && [0,1].includes(config?.lockfileVersion)) return config;
    } catch { /* A malformed lock is reported without its contents. */ }
    invalid(file);
  };
  const pkg=await json("package.json");
  const npm=(await json("package-lock.json"))?.packages;
  const bun=await json("bun.lock");
  const manager=typeof pkg?.packageManager==="string"?pkg.packageManager.split("@")[0]:undefined;
  // A root npm entry can also be hoisted or transitive. Its version still
  // constrains RPC resolution when there is no direct dependency declaration.
  for(const key of Object.keys(npm??{})){
    if(!/^node_modules\/(?:@[^/]+\/)?[^/]+$/.test(key))continue;
    const version=npm[key]?.version;
    if(typeof version==="string" && /^[\w.+-]+$/.test(version))result[key]={version};
  }
  for(const [name,request] of Object.entries(pkg?.dependencies??{})){
    const key="node_modules/"+name;
    const version=result[key]?.version;
    if (!bun || (manager && manager!=="bun"))continue;
    const entry=bun.packages?.[name];
    if(!Array.isArray(entry) || typeof entry[0]!=="string" || !entry[0].startsWith(name+"@"))continue;
    const resolved=entry[0].slice(name.length+1);
    if(!/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(resolved))continue;
    if(typeof request!=="string" || bun.workspaces?.[""]?.dependencies?.[name]!==request)continue;
    const oldRequest=npm?.[""]?.dependencies?.[name];
    const different=version && version!==resolved;
    // Without an explicit manager, a stale npm root is only superseded for
    // an exact request corroborated by the installed package (checked later).
    const stale=different && typeof oldRequest==="string" && oldRequest!==request && request===resolved;
    result[key]={version:resolved,bun:true,staleNpm:stale?version:undefined,
      conflict:!!different && !stale && manager!=="bun"};
  }
  return result;
}
