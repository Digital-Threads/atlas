import {lstat,mkdir,readFile,realpath,writeFile} from "node:fs/promises";
import {basename,resolve} from "node:path";
import {createInterface} from "node:readline/promises";
import {checkMembers,checkWorkspace} from "../workspace/check.js";
import {discoverProjects,directoryId} from "../workspace/discover.js";
import {readRules,rulesFile} from "../workspace/local-rules.js";
import {publish,withWriter} from "../output/publish.js";
import type {ArchitectureGraph,LinkProposal} from "../core/types.js";
import {russian} from "./select-projects.js";

type Options={path:string; output:string; from?:string; accept?:string; replace?:boolean};

async function select(proposals:LinkProposal[],answer?:string) {
  for (const [i,p] of proposals.entries()) {
    const target=p.kind==="domain" ? (russian ? "внешний домен" : "external domain") :
      p.target+" "+p.basePath+" ("+p.sites[0].file+"#"+p.sites[0].startLine+")";
    console.log((i+1)+".",p.from,p.client,"→",target,"·",p.calls.length);
  }
  if (!proposals.length) {
    console.log(russian ? "Нет новых предложений." : "No new suggestions.");
    return [];
  }
  if (answer===undefined) {
    if (!process.stdin.isTTY) {
      console.log(russian ? "Для подтверждения укажите номера через --accept 1,3" : "Confirm by number with --accept 1,3");
      return [];
    }
    const rl=createInterface({input:process.stdin,output:process.stdout});
    try {
      answer=await rl.question(russian ?
        "Подтвердите только проверенные правила (например, 1,3). Enter — пропустить › " :
        "Confirm only verified rules (e.g. 1,3). Press Enter to skip › ");
    } finally {rl.close();}
  }
  if (!answer.trim()) return [];
  const numbers=answer.split(",").map(n=>Number(n.trim()));
  if (!numbers.every(n=>Number.isInteger(n)&&n>=1&&n<=proposals.length)) throw new Error("Invalid rule number.");
  return proposals.filter((_,i)=>numbers.includes(i+1));
}

export async function setupWorkspace(options:Options) {
  const root=await realpath(options.path);
  const output=resolve(root,options.output);
  if (options.from && options.accept!==undefined) throw new Error("Use --from or --accept separately.");
  const folder=resolve(root,".atlas");
  await mkdir(folder,{recursive:true});
  if (!(await lstat(folder)).isDirectory()) throw new Error("Expected a local .atlas directory.");
  const candidates=await discoverProjects(root,[],options.output);
  if (!candidates.length) throw new Error("This directory has no independent projects.");
  const previous=await readRules(root);
  let environment=previous?.environment ?? "local";
  let bindings=previous?.bindings ?? [];
  let channels=previous?.channels ?? [];
  let declarations=new Map(previous?.projects.map(p=>[p.id,p.grpcDeclarations]));
  let revision:string|undefined;
  if (options.from) {
    if (previous && !options.replace) throw new Error("Local rules already exist. Use --replace to replace them explicitly.");
    const checked=await checkWorkspace(resolve(root,options.from));
    if (checked.status!=="ready" || !checked.environment || checked.projects.some(p=>!candidates.some(c=>
      c.id===p.id && resolve(root,c.path)===p.root))) throw new Error("Use a verified manifest with the same project IDs and directories.");
    declarations=new Map(checked.projects.map(p=>[p.id,p.grpcDeclarations]));
    environment=checked.environment;
    bindings=checked.bindings;
    channels=checked.channels;
  } else {
    const graph:ArchitectureGraph=JSON.parse(await readFile(resolve(output,"graph.json"),"utf8"));
    const ws=graph.workspace;
    if (graph.project.root!==root || !ws?.discovered || ws.environment!==environment) throw new Error("Scan this directory first.");
    revision=ws.revision;
    const selected=await select(ws.proposals ?? [],options.accept);
    if (!selected.length) return;
    if (previous?.projects.some(saved=>candidates.some(c=>c.id===saved.id && c.path!==saved.path))) {
      throw new Error("Saved project directories changed. Check .atlas/links.json before adding rules.");
    }
    bindings=[...bindings,...selected.map(p=>({from:p.from,client:p.client,protocol:"http",environment,
      ...p.kind==="domain" ? {external:p.client} : {target:p.target,basePath:p.basePath}}))];
  }
  const projects=candidates.map(({id,path})=>({id,path,grpcDeclarations:declarations.get(id)}));
  const settings={version:1,id:directoryId(basename(root)),environment,projects,bindings,channels};
  const checked=await checkMembers(root,settings);
  if (checked.status!=="ready") throw new Error("Check selected rule scope and scan again.");
  const json=JSON.stringify(settings,null,2)+"\n";
  if (Buffer.byteLength(json)>1024*1024) throw new Error("Local rules exceed 1 MiB.");
  await withWriter(folder,async()=>{
    if (JSON.stringify(previous)!==JSON.stringify(await readRules(root)) ||
      (revision && revision!==JSON.parse(await readFile(resolve(output,"metadata.json"),"utf8")).inputFingerprint))
      throw new Error("The report or rules changed. Scan again.");
    await publish(folder,stage=>writeFile(resolve(stage,"links.json"),json,{mode:0o600}));
  });
  console.log(rulesFile,"·",environment,"·",bindings.length,"HTTP/RPC ·",channels.length,russian ? "каналов. Повторите atlas scan." : "channels. Run atlas scan again.");
}
