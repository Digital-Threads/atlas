import { createHash } from "node:crypto";
import { readdir } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { exclusions } from "../scanner/exclusions.js";
import { ignoredDirectory, readIgnore } from "../scanner/file-scanner.js";

export interface Candidate { id:string; path:string; kind:"repo"|"project"|"sources" }

const markers=new Set(["package.json","nest-cli.json","nx.json","pnpm-workspace.yaml","go.mod","pom.xml",
  "pyproject.toml","Cargo.toml","composer.json","settings.gradle","settings.gradle.kts","buf.yaml"]);
const code=/^(?:dockerfile|jenkinsfile)$|\.(?:tsx?|jsx?|graphql|gql|prisma|sql|proto|tf|hcl|ya?ml|toml|sh|tpl)$/i;
export function directoryId(path:string) {
  if (/^[a-zA-Z0-9_][\w.-]*$/.test(path)) return path;
  const name=basename(path).replace(/[^\w.-]+/g,"-").replace(/^[-.]+/,"") || "project";
  return name+"-"+createHash("sha256").update(path).digest("hex").slice(0,8);
}

// Look at directory entries and ignore files only. An application/monorepo
// owns its descendants, so a package inside it must not be scanned twice.
export async function discoverProjects(root:string, ignore:string[]=[], output=".atlas"):Promise<Candidate[]> {
  return (await inspectDirectories(root,ignore,output)).projects;
}

export async function inspectDirectories(root:string,ignore:string[],output:string) {
  const unrecognized:string[]=[];
  // Report counts only for excluded trees. Their names and contents may be private.
  let ignored=0;
  const skip=exclusions(ignore);
  const destination=resolve(root,output);
  const projects:Candidate[]=[];
  async function walk(path:string, parentSkip:(path:string)=>boolean):Promise<boolean> {
    const dir=resolve(root,path);
    const entries=await readdir(dir,{withFileTypes:true});
    const repo=entries.some(e=>e.name===".git" && (e.isDirectory() || e.isFile()));
    const project=entries.some(e=>e.isFile() && markers.has(e.name));
    if (project || (repo && path)) {
      if (path) projects.push({id:directoryId(path),path,kind:repo?"repo":"project"});
      return false;
    }
    const rules=await readIgnore(dir);
    const exclude=(p:string)=>parentSkip(p) || rules.ignores(path?p.slice(path.length+1):p);
    const start=projects.length;
    let sources=false;
    for(const e of entries) {
      if(e.isSymbolicLink() || e.name.startsWith(".") || Array.from(e.name).some(c=>c.charCodeAt(0)<32 || c.charCodeAt(0)===127))continue;
      const rel=path?path+"/"+e.name:e.name;
      if(e.isFile() && code.test(e.name) && !exclude(rel)) sources=true;
      if(!e.isDirectory() || resolve(root,rel)===destination)continue;
      if(ignoredDirectory(e.name) || exclude(rel+"/")) {ignored++;continue;}
      const before=projects.length;
      const hasSources=await walk(rel,exclude);
      if(!path && hasSources) projects.push({id:directoryId(rel),path:rel,kind:"sources"});
      else if(!path && projects.length===before)unrecognized.push(rel);
      sources ||= hasSources;
    }
    return sources && projects.length===start;
  }
  await walk("",skip);
  // A loose source tree without independent roots is one project.
  if(!projects.some(p=>p.kind!=="sources"))return {projects:[],unrecognized:[],ignored};
  projects.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  return {projects,unrecognized:unrecognized.sort(),ignored};
}

export function selectProjects(projects:Candidate[],answer:string,russian=false) {
  const text=answer.trim();
  if(!text || /^(?:all|все|всё|\*)$/i.test(text))return projects;
  const selected=new Set<number>();
  for(const token of text.split(/[,\s]+/)) {
    const match=/^(\d+)(?:-(\d+))?$/.exec(token);
    if(!match) {
      const at=projects.findIndex(p=>p.id===token);
      if(at<0)throw new Error((russian ? "Неизвестный проект. Введите номера из списка." : "Unknown project. Enter numbers from the list."));
      selected.add(at);
      continue;
    }
    const start=Number(match[1]),end=Number(match[2]??start);
    if(start<1 || start>end || end>projects.length)throw new Error((russian ? "Номер вне списка или неверный диапазон." : "Number out of bounds or invalid range."));
    for(let i=start;i<=end;i++)selected.add(i-1);
  }
  return projects.filter((_,i)=>selected.has(i));
}
