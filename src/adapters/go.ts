import { dirname } from "node:path";
import type { GraphBuilder } from "../core/graph.js";
import type { AdapterContext } from "./adapter.js";

type Token={value:string;offset:number;line:number};
type Unit={path:string;pkg:string;values:string[];tokens:Token[];pairs:Map<number,number>;text:string};
type FunctionSite={unit:Unit;start:number;open:number;end:number;name:string;receiver?:string;id:string};

// Tokenize literals and comments before pairing delimiters. A commented route,
// a raw SQL string or an unmatched delimiter must never become a handler.
function parse(path:string,text:string):Unit|undefined {
  const tokens:Token[]=[],pairs=new Map<number,number>(),stack:number[]=[];
  const ends:Record<string,string>={")":"(","]":"[","}":"{"};
  let line=1;
  for(const match of text.matchAll(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|\x60[^\x60]*\x60|'(?:\\.|[^'\\\n])*'|\s+|[\p{L}_][\p{L}_\p{N}]*|:=|./gu)){
    const value=match[0],at=line;
    line+=value.split("\n").length-1;
    if(/^(?:\s|\/\/|\/\*)/.test(value))continue;
    if(value==='"'||value==="\x60"||value==="'"||text.startsWith("/*",match.index))return;
    const i=tokens.length;
    if("([{".includes(value))stack.push(i);
    if(Object.hasOwn(ends,value)){
      const open=stack.pop();
      if(open===undefined || tokens[open].value!==ends[value])return;
      pairs.set(open,i);pairs.set(i,open);
    }
    tokens.push({value,offset:match.index,line:at});
  }
  if(stack.length || tokens[0]?.value!=="package" || !tokens[1])return;
  return {path,pkg:dirname(path)+"/"+tokens[1].value,tokens,pairs,text,values:tokens.map(t=>t.value)};
}
const identifier=(s:string)=>/^[a-zA-Z_]\w*$/.test(s);
const decode=(s:string)=>/^"[^"\\]*"$/.test(s) ? s.slice(1,-1) : undefined;
function body(u:Unit,i:number) {
  if(u.tokens[i]?.value!=="(")return;
  for(let k=u.pairs.get(i)!+1;k<u.tokens.length;k++){
    const s=u.tokens[k].value;
    if(s==="{")return k;
    if(s==="func" || s===";" || s==="}")return;
    if(s==="(" || s==="[")k=u.pairs.get(k)!;
  }
}
function preview(f:FunctionSite) {
  const {tokens,text}=f.unit;
  // Hide literal contents and comments, retaining source lines and identifiers.
  return text.slice(tokens[f.start].offset,tokens[f.end].offset+1)
    .replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\\n])*"|\x60[^\x60]*\x60/g,
      s=>'"…"'+s.replace(/[^\n]/g,"")).slice(0,6000);
}
export async function goRoutes(context:AdapterContext,builder:GraphBuilder) {
  const units:Unit[]=[], names=new Map<string,FunctionSite|null>(), constants=new Map<string,string|null>();
  for(const file of context.files){
    if(file.extension!==".go" || /(?:_test|\.pb)\.go$|(^|\/)(?:vendor|testdata)\//.test(file.path))continue;
    const text=await context.readFile(file);
    if(/^\/\/ Code generated .* DO NOT EDIT\./m.test(text))continue;
    const u=parse(file.path,text);
    if(!u)continue;
    units.push(u);
    const t=u.values;
    for(let i=0;i<t.length;i++){
      if(t[i]==="{"){i=u.pairs.get(i)!;continue;}
      if(t[i]==="const"){
        const group=t[i+1]==="(";
        const end=group?u.pairs.get(i+1)!:i+2;
        for(let k=i+(group?2:1);k<end;k++){
          if(!identifier(t[k]) || t[k+1]!=="=" || t[k+3]==="+")continue;
          const value=decode(t[k+2]??"");
          if(value===undefined)continue;
          const key=u.pkg+"."+t[k];
          constants.set(key,constants.has(key)?null:value);
        }
      }
      if(t[i]!=="func")continue;
      let j=i+1,receiver:string|undefined;
      if(t[j]==="("){const close=u.pairs.get(j)!;receiver=t[close-1];j=close+1;}
      if(!identifier(t[j]))continue;
      const open=body(u,j+1);
      if(open===undefined)continue;
      const name=(receiver?receiver+".":"")+t[j],key=u.pkg+"."+name;
      names.set(key,names.has(key)?null:{unit:u,start:i,open,end:u.pairs.get(open)!,name,receiver,id:"method:go:"+key});
      i=u.pairs.get(open)!;
    }
  }
  if(!units.length)return;
  const queued=new Map<string,FunctionSite>();
  function add(f:FunctionSite) {
    if(queued.has(f.id))return;
    queued.set(f.id,f);
    const {path,tokens}=f.unit;
    builder.addNode({id:f.id,type:"method",name:f.name,label:f.name,file:path,language:"go",framework:"go",
      source:"static_analysis",sourceLocation:{file:path,startLine:tokens[f.start].line,endLine:tokens[f.end].line},
      metadata:{sourcePreview:preview(f)}});
    builder.addEdge({from:"file:"+path,to:f.id,type:"declares"});
  }
  for(const f of names.values()){
    if(!f)continue;
    const u=f.unit,t=u.values;
    if(!/Router|ServeMux|net\/http|\.HandleFunc\(/.test(u.text))continue;
    const receivers=new Map<string,string>(),mux=new Set<string>();
    const prefix=new Map<string,string|null>();
    const restore=new Map<number,()=>void>();
    const literal=(a:number,b:number)=>{
      let path="";
      for(let j=a;j<b;j+=2){
        const part=decode(t[j])??constants.get(u.pkg+"."+t[j]);
        if(part==null || (j+1<b && t[j+1]!=="+"))return;
        path+=part;
      }
      return path;
    };
    for(let i=f.start;i<f.end;i++){
      restore.get(i)?.();
      if(t[i]===":=" && t[i+1]==="&" && t[i+3]==="{")receivers.set(t[i-1],t[i+2]);
      if(t[i]===":=" && t[i+1]==="http" && t[i+3]==="NewServeMux")mux.add(t[i-1]);
      if(t[i]===":=" && t[i+1]==="router" && t[i+2]==="." && t[i+3]==="New")prefix.set(t[i-1],"");
      if(i<f.open && t[i]==="Router" && t[i-4]!==")" && t[i-1]==="." && t[i-3]==="*" && !prefix.has(t[i-4]))prefix.set(t[i-4],"");
      if(t[i+1]!=="." || t[i+3]!=="(")continue;
      const owner=t[i],method=t[i+2],end=u.pairs.get(i+3)!;
      if(method==="Group" || method==="Route" || method==="Host" || method==="Hosts"){
        const fn=method==="Group"?i+4:t.indexOf("func",i+4);
        if(fn>=0 && fn<end && t[fn]==="func" && t[fn+1]==="("){
          const name=t[fn+2],base=prefix.get(owner),previous=prefix.get(name);
          const part=method==="Route"?literal(i+4,fn-1):"";
          prefix.set(name,base==null||part==null?null:base+part);
          restore.set(end,()=>{if(previous===undefined)prefix.delete(name);else prefix.set(name,previous);});
        }
        continue;
      }
      const net=method==="HandleFunc" && (owner==="http" || mux.has(owner));
      if(!net && (!/^(GET|HEAD|POST|PUT|DELETE|PATCH|OPTIONS)$/.test(method) || prefix.get(owner)==null))continue;
      const comma=t.indexOf(",",i+4);
      if(comma<0 || comma>=end)continue;
      const value=literal(i+4,comma);
      if(!value)continue;
      const spec=net?value:method+" "+prefix.get(owner)+value;
      const parts=spec.match(/^(GET|HEAD|POST|PUT|DELETE|PATCH|OPTIONS) (\/[^\s?#]*)$/);
      if(!parts)continue;
      const [,verb,path]=parts,first=comma+1,line=u.tokens[i].line;
      let target:FunctionSite|undefined|null;
      if(t[first]==="func"){
        const open=body(u,first+1);
        if(open!==undefined)target={unit:u,start:first,open,end:u.pairs.get(open)!,name:"http.HandlerFunc",id:"method:go:"+u.path+"#"+u.tokens[first].offset};
      }else if(t[first+1]==="."){
        const receiver=receivers.get(t[first]);
        if(receiver && [",",")"].includes(t[first+3]))target=names.get(u.pkg+"."+receiver+"."+t[first+2]);
      }else if([",",")"].includes(t[first+1]))target=names.get(u.pkg+"."+t[first]);
      if(!target)continue;
      add(target);
      const id="route:"+verb+":"+path+"@"+encodeURIComponent(u.path+":"+u.tokens[i].offset);
      const sourceLocation={file:u.path,startLine:line,endLine:line};
      builder.addNode({id,type:"route",label:spec,name:spec,file:u.path,sourceLocation,source:"static_analysis",language:"go",framework:"go",
        metadata:{method:verb,httpMethod:verb,path,goRegistration:true,unknownConstraint:!net}});
      builder.addEdge({from:"file:"+u.path,to:id,type:"declares"});
      builder.addEdge({from:id,to:target.id,type:"handles",metadata:{evidence:sourceLocation,client:"go.handler"}});
    }
  }
  // Resolve only direct calls to unique functions in this exact Go package.
  for(const f of queued.values()){
    const {tokens,path,pkg}=f.unit;
    for(let i=f.open+1;i<f.end;i++){
      if(tokens[i+1].value!=="(" || tokens[i-1].value==="." || tokens[i-1].value==="func")continue;
      const target=names.get(pkg+"."+tokens[i].value);
      if(!target || target===f)continue;
      add(target);
      const line=tokens[i].line;
      builder.addEdge({from:f.id,to:target.id,type:"calls",label:"go:"+tokens[i].offset,source:"heuristic",
        metadata:{evidence:{file:path,startLine:line,endLine:line}}});
    }
  }
}
