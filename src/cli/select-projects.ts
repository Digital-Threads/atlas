import { realpath } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { inspectDirectories, selectProjects, type Candidate } from "../workspace/discover.js";

export const russian = /^ru(?:[._-]|$)/i.test(process.env.LC_ALL || process.env.LC_MESSAGES || process.env.LANG || "");

export async function chooseProjects(options:{path:string;output:string;ignore:string[];all?:boolean;projects?:string}) {
  const {projects:found,unrecognized,ignored}=await inspectDirectories(options.path,options.ignore,options.output);
  if(!found.length){
    if(options.projects)throw new Error((russian ? "В этой папке нет списка отдельных проектов." : "No separate projects were found here."));
    return;
  }
  if(unrecognized.length)console.log((russian ? "Без признаков проекта или поддерживаемого кода · " : "No project markers or supported code · ")+unrecognized.join(", "));
  const directory=await realpath(options.path);
  const result=(projects:Candidate[])=>{
    const chosen=new Set(projects.map(p=>p.id));
    return {directory,projects,discovered:found.length,discovery:{
      unrecognized,ignored,unselected:found.filter(p=>!chosen.has(p.id)).map(p=>p.path),
    }};
  };
  if(options.projects!==undefined){
    if(!options.projects.trim())throw new Error((russian ? "Укажите номера проектов или --all." : "Specify project numbers or --all."));
    return result(selectProjects(found,options.projects,russian));
  }
  if(found.length===1 || options.all)return result(found);
  console.log((russian ? "\nНайдено проектов и папок с кодом · " : "\nProjects and source directories found · ")+found.length);
  const labels={repo:"Git",project:(russian ? "проект" : "project"),sources:(russian ? "исходники" : "sources")};
  for(const [i,p] of found.entries()) console.log("  "+String(i+1).padStart(2)+". "+p.path+"  ·  "+labels[p.kind]);
  if(!process.stdin.isTTY) throw new Error((russian ? "Для запуска без терминала укажите --all или --projects 1,3-5. Для одной общей папки используйте --single." : "For non-interactive scans pass --all or --projects 1,3-5. Use --single to scan as one project."));
  const rl=createInterface({input:process.stdin,output:process.stdout});
  try {
    const abort=new AbortController();
    rl.on("SIGINT",()=>abort.abort());
    for(;;){
      const answer=await rl.question((russian ? "\nЧто сканировать? Enter — все, номера 1,3-5, q — отмена › " : "\nScan which projects? Enter for all, numbers like 1,3-5, q to cancel › "),{signal:abort.signal});
      if(/^q$/i.test(answer.trim()))throw new Error((russian ? "Сканирование отменено." : "Scan canceled."));
      try { return result(selectProjects(found,answer,russian)); }
      catch(error){console.log((error as Error).message);}
    }
  } finally {rl.close();}
}
