import { createHash } from "node:crypto";
import type { GraphBuilder } from "../core/graph.js";

type Field = { name:string; type:string; tag:number; line:number };
const lineAt = (source:string,offset:number) => source.slice(0,offset).split("\n").length;

// A partial message cannot establish equality. Only accept top-level, local
// proto3 messages whose entire body consists of scalar field declarations.
function messages(text:string) {
  const known = new Map<string,Field[]>();
  const duplicate = new Set<string>();
  let depth=0;
  for (const match of text.matchAll(/\bmessage\s+(\w+)\s*\{([^{}]*)\}|[{}]/g)) {
    if (match[0]==="{") {depth++;continue;}
    if (match[0]==="}") {depth--;continue;}
    if (depth!==0) continue;
    const [,name,body]=match;
    if (duplicate.has(name)) {known.delete(name);continue;}
    duplicate.add(name);
    const fields:Field[]=[];
    const start=match.index+match[0].indexOf("{")+1;
    let valid=true;
    for (const part of body.matchAll(/[^;]+;?/g)) {
      if (!part[0].trim()) continue;
      const field=part[0].match(/^\s*((?:(?:optional|repeated)\s+)?(?:double|float|u?int(?:32|64)|sint(?:32|64)|s?fixed(?:32|64)|bool|string|bytes))\s+(\w+)\s*=\s*(\d+)\s*;$/);
      if (!field || fields.some(f=>f.name===field[2] || f.tag===Number(field[3]))) {valid=false;break;}
      fields.push({type:field[1].replace(/\s+/g," "),name:field[2],tag:Number(field[3]),
        line:lineAt(text,start+part.index+part[0].search(/\S/))});
    }
    if (valid) known.set(name,fields);
  }
  return known;
}

function signature(known:Map<string,Field[]>,input:string,output:string) {
  const describe=(name:string)=>known.get(name)?.map(f=>[f.name,f.type,f.tag]).sort((a,b)=>Number(a[2])-Number(b[2]));
  if (known.has(input) && known.has(output)) {
    return createHash("sha256").update(JSON.stringify([input,describe(input),output,describe(output)])).digest("hex");
  }
}

// Unary RPC declarations only. Preserve line numbers when removing comments.
export function parseProto(builder: GraphBuilder, file: string, source: string) {
  const text = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"/g, part => part.replace(/[^\n]/g, " "));
  const known = /^\s*syntax\s*=\s*["']proto3["']\s*;/.test(source) ? messages(text) : new Map<string,Field[]>();
  const namespace = text.match(/\bpackage\s+([\w.]+)\s*;/)?.[1] ?? "";
  for (const service of text.matchAll(/\bservice\s+(\w+)\s*\{/g)) {
    const start = service.index + service[0].length;
    let end = start;
    let depth = 1;
    for (; end < text.length && depth; end++) {
      if (text[end] === "{") depth++;
      else if (text[end] === "}") depth--;
    }
    if (depth) continue;
    for (const rpc of text.slice(start, end).matchAll(/\brpc\s+(\w+)\s*\(\s*([\w.]+)\s*\)\s*returns\s*\(\s*([\w.]+)\s*\)/g)) {
      const line = lineAt(text,start+rpc.index);
      const name = [namespace, service[1], rpc[1]].filter(Boolean).join(".");
      const id = "rpc_contract:" + name + "@" + file + "#" + line;
      const [,operation,input,output]=rpc;
      builder.addNode({ id, type: "rpc_contract", label: name, file, framework: "grpc", source: "static_analysis",
        sourceLocation: { file, startLine: line, endLine: line + rpc[0].split("\n").length - 1 },
        metadata: { namespace, service: service[1], rpc: operation, input, output, signature:signature(known,input,output) } });
      builder.addEdge({ from: "file:" + file, to: id, type: "declares" });
      for (const field of known.get(output) ?? []) {
        const label=output+"."+field.name;
        const key="rpc_field:"+[namespace,label].filter(Boolean).join(".")+"@"+file;
        builder.addNode({id:key,type:"rpc_field",label,name:field.name,file,framework:"grpc",source:"static_analysis",
          sourceLocation:{file,startLine:field.line,endLine:field.line},
          metadata:{namespace,message:output,tag:field.tag,dataType:field.type}});
        builder.addEdge({from:"file:"+file,to:key,type:"declares"});
        builder.addEdge({from:id,to:key,type:"references",label:"response_field"});
      }
    }
  }
}
