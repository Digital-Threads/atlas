import { ts } from "ts-morph";
import { Kind, parse } from "graphql";
import { load } from "js-yaml";
import type { AdapterContext } from "./adapter.js";
import type { ApiDeclaration } from "../core/client.js";
import { isTestSource } from "./nest-applications.js";

function object(value:unknown):value is Record<string,unknown> {
  return !!value && typeof value==="object" && !Array.isArray(value);
}
const safe=(path:string)=>path.length<=300 && /^\/[\w./{}~-]*$/.test(path) && !path.includes("..") && !path.includes("//");

function schema(text:string,file:string):ApiDeclaration[] {
  if(!/\b(?:type|extend)\s+\w+/.test(text))return [];
  try {
    const {definitions}=parse(text,{maxTokens:100000});
    const roots=new Map<string,string>();
    for(const def of definitions)if(def.kind===Kind.SCHEMA_DEFINITION || def.kind===Kind.SCHEMA_EXTENSION)
      for(const field of def.operationTypes??[])roots.set(field.type.name.value,field.operation[0].toUpperCase()+field.operation.slice(1));
    if(!definitions.some(d=>d.kind===Kind.SCHEMA_DEFINITION))
      for(const name of ["Mutation","Query","Subscription"])if(!roots.has(name))roots.set(name,name);
    return definitions.flatMap(def=>{
      if(def.kind!==Kind.OBJECT_TYPE_DEFINITION && def.kind!==Kind.OBJECT_TYPE_EXTENSION)return [];
      const op=roots.get(def.name.value);
      return op ? (def.fields??[]).map(field=>({kind:"graphql" as const,file,line:field.loc?.startToken.line,label:op+" "+field.name.value})) : [];
    });
  }catch{return [];}
}

// openapi-typescript declares absent verbs as optional never. Only a
// required reference into operations is evidence of a declared operation.
function typedPaths(text:string,file:string):ApiDeclaration[] {
  if(!/interface\s+paths\s*\{/.test(text) || !/operations\s*\[/.test(text))return [];
  const ast=ts.createSourceFile(file,text,ts.ScriptTarget.Latest);
  const declarations:ApiDeclaration[]=[];
  for(const stmt of ast.statements) {
    if(!ts.isInterfaceDeclaration(stmt) || stmt.name.text!=="paths")continue;
    for(const path of stmt.members) {
      if(!ts.isPropertySignature(path) || !ts.isStringLiteral(path.name) || !safe(path.name.text) ||
        !path.type || !ts.isTypeLiteralNode(path.type))continue;
      for(const entry of path.type.members) {
        if(!ts.isPropertySignature(entry) || entry.questionToken || !entry.type || !ts.isIndexedAccessTypeNode(entry.type) ||
          entry.type.objectType.getText(ast)!=="operations" || !ts.isLiteralTypeNode(entry.type.indexType) ||
          !ts.isStringLiteral(entry.type.indexType.literal) || !ts.isIdentifier(entry.name) ||
          !/^(get|head|post|put|delete|patch|options)$/.test(entry.name.text))continue;
        declarations.push({kind:"typescript",file,line:ast.getLineAndCharacterOfPosition(entry.getStart(ast)).line+1,
          label:entry.name.text.toUpperCase()+" "+(path.name.text.replace(/\/$/,"")||"/")});
      }
    }
  }
  return declarations;
}

// Only read operations explicitly listed in a local paths map. Do not fetch
// references, store server origins or infer that the server implements them.
export async function scanApiDeclarations(context:AdapterContext) {
  const declarations:ApiDeclaration[]=[];
  for(const file of context.files) {
    if(isTestSource(file.path))continue;
    if(file.extension===".graphql" || file.extension===".gql") {
      declarations.push(...schema(await context.readFile(file),file.path));
      continue;
    }
    if(file.extension===".ts" && /(?:schema|openapi|types|api)/i.test(file.path)){
      declarations.push(...typedPaths(await context.readFile(file),file.path));
      continue;
    }
    if(![".json",".yml",".yaml"].includes(file.extension))continue;
    const text=await context.readFile(file);
    if(!/["']?openapi["']?\s*:/.test(text) || !/["']?paths["']?\s*:/.test(text))continue;
    let doc:unknown;
    try{doc=file.extension===".json"?JSON.parse(text):load(text);} catch {continue;}
    if(!object(doc) || typeof doc.openapi!=="string" || !/^3\.\d+\.\d+/.test(doc.openapi) || !object(doc.paths))continue;
    for(const [path,item] of Object.entries(doc.paths)) {
      if(!safe(path) || !object(item))continue;
      for(const [method,definition] of Object.entries(item)) {
        if(!/^(get|head|post|put|delete|patch|options)$/.test(method) || !object(definition))continue;
        const servers=definition.servers??item.servers??doc.servers;
        const bases=Array.isArray(servers) ? servers.flatMap(s=>object(s) && typeof s.url==="string" && safe(s.url) &&
          !/[{}]/.test(s.url) ? [s.url.replace(/\/$/,"")] : []) : [];
        const base=new Set(bases);
        const label=method.toUpperCase()+" "+(path.replace(/\/$/,"")||"/");
        declarations.push({kind:"openapi",label,file:file.path,...(base.size ? {bases:[...base]}:{})});
      }
    }
  }
  return declarations;
}
