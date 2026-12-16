import { providers, endpointMap, apolloDocument, type BridgeFacts } from "./client-bridge.js";
import { posix as path } from "node:path";
import { ts } from "ts-morph";
import { Kind, parse } from "graphql";
import type { ClientUnit } from "../core/client.js";
import type { AdapterContext } from "./adapter.js";
import { isTestSource } from "./nest-applications.js";

type Reference={file:string;name:string};
type Use={name:string;line:number;wrapped?:string};
type Unit=ClientUnit & BridgeFacts & {uses:Use[];rendersArgument?:boolean;
  rest?:{package:string;name:string;wrapped:boolean};
  sites?:{root:string;path:string[];line:number}[]};
type Module={
  imports:Map<string,Reference>;
  exports:Map<string,Reference>;
  stars:string[];
  locals:Map<string,Unit>;
};
type Document={name:string;operation:string;label:string;file:string;line:number};
const up=(s:string)=>s[0]?.toUpperCase()+s.slice(1);
const literal=(n?:ts.Node)=>n && ts.isStringLiteralLike(n) ? n.text : undefined;
const verb=/^(get|post|put|patch|delete|head|options)$/i;

function documents(text:string,file:string,line=1) {
  const docs:Document[]=[];
  if(!/\b(query|mutation|subscription)\b/.test(text))return docs;
  try {
    for(const def of parse(text,{maxTokens:20000}).definitions) {
      if(def.kind!==Kind.OPERATION_DEFINITION)continue;
      const operation=up(def.operation);
      for(const field of def.selectionSet.selections)if(field.kind===Kind.FIELD) {
        docs.push({name:def.name?.value??"",operation,label:operation+" "+field.name.value,file,
          line:line+(field.loc?.startToken.line??1)-1});
      }
    }
  } catch { /* malformed documents do not prove a field */ }
  return docs;
}

// Keep relative paths only. Never copy request options, query strings,
// authorization headers, GraphQL variables, or environment values.
function http(call:ts.CallExpression) {
  const target=call.expression;
  const method=ts.isPropertyAccessExpression(target)?target.name.text:"";
  let action:string|undefined, url:ts.Expression|undefined;
  const [first,second]=call.arguments;
  if(["useQuery","useMutation","useInfiniteQuery","useSuspenseQuery","request"].includes(method)) {
    action=literal(first);url=second;
  } else if(verb.test(method)) {
    if(!ts.isPropertyAccessExpression(target) ||
      !/(?:axios|api|http|client|bff|request|fetch|transport)/i.test(target.expression.getText()) ||
      (second && (ts.isArrowFunction(second) || ts.isFunctionExpression(second))))return;
    action=method;url=first;
  } else if((ts.isIdentifier(target)&&target.text==="fetch") || method==="fetch") {
    action="GET";url=first;
    if(second) {
      if(!ts.isObjectLiteralExpression(second))return;
      for(const prop of second.properties) {
        if(ts.isSpreadAssignment(prop) || (prop.name && ts.isComputedPropertyName(prop.name)))return;
        if(prop.name && (ts.isIdentifier(prop.name)||ts.isStringLiteral(prop.name)) && prop.name.text==="method")
          action=ts.isPropertyAssignment(prop)?literal(prop.initializer):undefined;
      }
    }
  }
  if(!url || !action || !verb.test(action))return;
  let value=literal(url);
  if(ts.isTemplateExpression(url))value=url.head.text+url.templateSpans.map(s=>":param"+s.literal.text).join("");
  if(!value?.startsWith("/") || value.startsWith("//"))return;
  const route=value.split(/[?#]/)[0].replace(/\/$/,"")||"/";
  if(!/^\/[\w./:{}~-]*$/.test(route) || route.includes("..") || route.length>300)return;
  return action.toUpperCase()+" "+route;
}

function readModule(file:string,text:string,docs:Document[]) {
  const ast=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true);
  const mod:Module={imports:new Map(),exports:new Map(),stars:[],locals:new Map()};
  const line=(n:ts.Node)=>ast.getLineAndCharacterOfPosition(n.getStart(ast)).line+1;
  const queries=new Map<string,Document[]>();
  function inline(n:ts.Node|undefined) {
    if(!n)return;
    const template=ts.isTaggedTemplateExpression(n)?n.template:n;
    const value=literal(template);
    if(value && /\b(query|mutation|subscription)\b/.test(value))return documents(value,file,line(template));
  }
  for(const stmt of ast.statements) {
    if(ts.isImportDeclaration(stmt) && stmt.importClause && !stmt.importClause.isTypeOnly) {
      const file=literal(stmt.moduleSpecifier);
      if(!file)continue;
      const {name,namedBindings}=stmt.importClause;
      if(name)mod.imports.set(name.text,{file,name:"default"});
      if(namedBindings && ts.isNamedImports(namedBindings))for(const el of namedBindings.elements) {
        if(!el.isTypeOnly)mod.imports.set(el.name.text,{file,name:el.propertyName?.text??el.name.text});
      }
    } else if(ts.isExportDeclaration(stmt) && !stmt.isTypeOnly) {
      const file=literal(stmt.moduleSpecifier)??"";
      if(stmt.exportClause && ts.isNamedExports(stmt.exportClause))for(const el of stmt.exportClause.elements) {
        if(!el.isTypeOnly)mod.exports.set(el.name.text,{file,name:el.propertyName?.text??el.name.text});
      }
      if(!stmt.exportClause && file)mod.stars.push(file);
    } else if(ts.isExportAssignment(stmt) && ts.isIdentifier(stmt.expression)) {
      mod.exports.set("default",{file:"",name:stmt.expression.text});
    } else if(ts.isVariableStatement(stmt)) {
      for(const d of stmt.declarationList.declarations)if(ts.isIdentifier(d.name)) {
        const found=inline(d.initializer);
        if(found?.length)queries.set(d.name.text,found);
      }
    }
  }
  const maps=text.includes("ApolloFetchAdapterFn")?providers(ast,mod.imports,line):undefined;
  function unit(name:string,body:ts.Node,exported:boolean,primary=false) {
    const shadowed=new Set<string>();
    function bindings(binding:ts.BindingName) {
      if(ts.isIdentifier(binding))shadowed.add(binding.text);
      else for(const item of binding.elements)if(ts.isBindingElement(item))bindings(item.name);
    }
    function collect(n:ts.Node) {
      if(ts.isParameter(n) || ts.isVariableDeclaration(n))bindings(n.name);
      if(ts.isFunctionDeclaration(n) && n.name && n!==body)shadowed.add(n.name.text);
      ts.forEachChild(n,collect);
    }
    collect(body);
    // A branch describes local control flow, never a flag value at runtime.
    // Do not export arbitrary expressions, request options or literal values.
    function branch(call:ts.CallExpression) {
      for(let child:ts.Node=call;child!==body;child=child.parent) {
        const node=child.parent;
        if(ts.isFunctionLike(node))return;
        if(ts.isBlock(node)) {
          for(const prev of node.statements.slice(0,node.statements.indexOf(child as ts.Statement)).reverse()) {
            if(!ts.isIfStatement(prev) || prev.elseStatement)continue;
            const arm=prev.thenStatement;
            const exit=ts.isBlock(arm)?arm.statements.at(-1):arm;
            if(!exit || (!ts.isReturnStatement(exit) && !ts.isThrowStatement(exit)))continue;
            const test=prev.expression;
            const negated=ts.isPrefixUnaryExpression(test) && test.operator===ts.SyntaxKind.ExclamationToken;
            const flag=negated?test.operand:test;
            if(ts.isIdentifier(flag))return {flag:flag.text,truthy:negated,line:line(test)};
          }
        }
        if(!ts.isConditionalExpression(node) && !ts.isIfStatement(node))continue;
        const test=ts.isIfStatement(node)?node.expression:node.condition;
        if(test===child)continue;
        const positive=ts.isIfStatement(node)?node.thenStatement:node.whenTrue;
        const negate=ts.isPrefixUnaryExpression(test) && test.operator===ts.SyntaxKind.ExclamationToken;
        const flag=negate?test.operand:test;
        if(!ts.isIdentifier(flag))return;
        return {flag:flag.text,truthy:(positive===child)!==negate,line:line(test)};
      }
    }
    function factory(call:ts.CallExpression) {
      const target=call.expression;
      if(!ts.isPropertyAccessExpression(target) || !ts.isIdentifier(target.expression))return;
      const name=target.expression.text;
      for(let node:ts.Node=call;node!==body;node=node.parent) {
        if(ts.isArrowFunction(node) && !node.parameters.some(p=>p.name.getText().includes(name)))continue;
        if(ts.isFunctionLike(node) || ts.isCatchClause(node) || ts.isForStatement(node) ||
          ts.isForInStatement(node) || ts.isForOfStatement(node))return;
        if(!ts.isBlock(node))continue;
        for(const stmt of node.statements) {
          if((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt)) && stmt.name?.text===name)return;
          if(!ts.isVariableStatement(stmt))continue;
          for(const d of stmt.declarationList.declarations) {
            if(!ts.isIdentifier(d.name)) {
              if(d.name.getText().includes(name))return;
              continue;
            }
            if(d.name.text!==name)continue;
            const init=d.initializer;
            if(!(stmt.declarationList.flags & ts.NodeFlags.Const) || !init || d.end>call.pos ||
              !ts.isCallExpression(init) || !ts.isIdentifier(init.expression))return;
            return {name:init.expression.text,line:line(init)};
          }
        }
      }
    }
    const result:Unit={file,name,map:maps?.get(name),routes:endpointMap(body,line),line:line(body),component:false,terms:[],calls:[],requests:[],uses:[]};
    // A wrapper must actually render its first parameter in the returned
    // component. Names such as withSomething alone are insufficient.
    if(ts.isFunctionDeclaration(body) || ts.isArrowFunction(body) || ts.isFunctionExpression(body)) {
      const first=body.parameters[0]?.name;
      if(first && ts.isIdentifier(first) && body.body) {
        const name=first.text;
        const returned=(n:ts.ConciseBody)=>{
          if(!ts.isBlock(n))return n;
          const statement=n.statements.length===1 && n.statements[0];
          return statement && ts.isReturnStatement(statement)?statement.expression:undefined;
        };
        const wrapper=returned(body.body);
        if(wrapper && (ts.isArrowFunction(wrapper)||ts.isFunctionExpression(wrapper)) &&
          wrapper.parameters.every(p=>ts.isIdentifier(p.name) && p.name.text!==name)) {
          const content=returned(wrapper.body);
          const renders=(node:ts.Node):boolean=>{
            if(ts.isFunctionLike(node))return false;
            if((ts.isJsxSelfClosingElement(node)||ts.isJsxOpeningElement(node)) &&
              ts.isIdentifier(node.tagName) && node.tagName.text===name)return true;
            return !!ts.forEachChild(node,rendersChild);
          };
          function rendersChild(node:ts.Node){return renders(node)||undefined;}
          if(content && renders(content))result.rendersArgument=true;
        }
      }
    }
    const terms=new Set<string>();
    const add=(value:string)=>{
      const word=value.trim();
      if(/^[\p{L}][\p{L}\d _-]{2,55}$/u.test(word) && !/password|secret|token|key[_-]?id/i.test(word))terms.add(word);
    };
    // Resolve only imported ts-rest factories and contract symbols. Keep
    // arguments, credentials and the actual transport out of the snapshot.
    const factoryRef=(n:ts.Expression)=>{
      if(!ts.isCallExpression(n)||!ts.isIdentifier(n.expression))return;
      const ref=mod.imports.get(n.expression.text);
      if(ref?.file!=="@ts-rest/core" || ref.name!=="initClient")return;
      const arg=n.arguments[0];
      if(!arg || !ts.isIdentifier(arg) || shadowed.has(arg.text))return;
      const spec=mod.imports.get(arg.text);
      if(spec && /^(?:@[\w.-]+\/)?[\w.-]+$/.test(spec.file))return spec;
    };
    if(ts.isCallExpression(body)){
      const direct=factoryRef(body);
      const inner=body.arguments.length===1 && ts.isIdentifier(body.expression) &&
        mod.locals.has(body.expression.text) ? factoryRef(body.arguments[0]) : undefined;
      const spec=direct??inner;
      if(spec)result.rest={package:spec.file,name:spec.name,wrapped:!direct};
    }
    function visit(n:ts.Node) {
      if(ts.isTypeNode(n))return;
      if(ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) {
        result.component=true;
        if(ts.isIdentifier(n.tagName) && /^[A-Z]/.test(n.tagName.text))result.uses.push({name:n.tagName.text,line:line(n)});
        for(const a of n.attributes.properties)if(ts.isJsxAttribute(a) && ts.isIdentifier(a.name) &&
          ["title","aria-label","label","placeholder"].includes(a.name.text))add(literal(a.initializer)??"");
      }
      if(ts.isJsxText(n))add(n.text);
      if(ts.isPropertyAccessExpression(n) && /^[A-Z]/.test(n.name.text) && ts.isIdentifier(n.expression) && /^[A-Z]/.test(n.expression.text)) {
        add(n.name.text);add(n.expression.text);
        terms.add(n.expression.text+"."+n.name.text);
      }
      if(ts.isIdentifier(n) && /^[a-z]+[A-Z]/.test(n.text) && /[Uu]nread|[Ss]tatus|[Pp]ermission|[Nn]otification/.test(n.text))add(n.text);
      if(ts.isCallExpression(n)) {
        const target=n.expression;
        const name=ts.isIdentifier(target)?target.text:ts.isPropertyAccessExpression(target)?target.name.text:"";
        const at=line(n);
        if(ts.isIdentifier(target)) {
          const arg=n===body && n.arguments[0];
          const wrapped=arg && ts.isIdentifier(arg) && /^[A-Z]/.test(arg.text) ? arg.text : undefined;
          result.uses.push({name,line:at,wrapped});
        }
        const path:string[]=[];
        let root:ts.Expression=target;
        while(ts.isPropertyAccessExpression(root)){
          path.unshift(root.name.text);root=root.expression;
        }
        if(path.length && ts.isIdentifier(root) && !shadowed.has(root.text))
          (result.sites??=[]).push({root:root.text,path,line:at});
        const hook=apolloDocument(n,mod.imports);
        if(hook)(result.operations??=[]).push({hook,line:at});
        const label=http(n);
        if(label) {
          const receiver=ts.isPropertyAccessExpression(target) && ts.isIdentifier(target.expression)?target.expression.text:undefined;
          result.requests.push({label,via:name,source:"http",line:at,factory:factory(n),receiver,branch:branch(n)});
        }
        else if(/^(?:use)?(?:Query|Mutation|Subscription|LazyQuery)$/.test(name)) {
          const first=n.arguments[0];
          const chosen=first && ts.isIdentifier(first)?queries.get(first.text):inline(first);
          for(const d of chosen??[])result.requests.push({label:d.label,via:name,line:at,source:"document",document:{file:d.file,line:d.line}});
        }
      }
      ts.forEachChild(n,visit);
    }
    visit(body);
    result.uses=result.uses.filter(u=>!shadowed.has(u.name));
    result.terms=[...terms];
    mod.locals.set(name,result);
    if(exported)mod.exports.set(primary?"default":name,{file:"",name});
  }
  for(const stmt of ast.statements) {
    const flags=ts.canHaveModifiers(stmt)?ts.getModifiers(stmt):undefined;
    const exported=!!flags?.some(f=>f.kind===ts.SyntaxKind.ExportKeyword);
    const primary=!!flags?.some(f=>f.kind===ts.SyntaxKind.DefaultKeyword);
    if(ts.isFunctionDeclaration(stmt) && stmt.body)unit(stmt.name?.text??"default",stmt,exported,primary);
    if(ts.isVariableStatement(stmt))for(const d of stmt.declarationList.declarations) {
      if(d.initializer && ts.isIdentifier(d.name))unit(d.name.text,d.initializer,exported);
    }
    if(ts.isExportAssignment(stmt) && !ts.isIdentifier(stmt.expression))unit("default",stmt.expression,true,true);
  }
  for(const found of queries.values())docs.push(...found);
  return mod;
}

export async function scanClient(context:AdapterContext):Promise<ClientUnit[]> {
  if(!context.files.some(f=>/^\.[jt]sx$/.test(f.extension)) && !context.packages?.has("react"))return [];
  const mods=new Map<string,Module>(),docs:Document[]=[];
  const scopes=new Set<string>(),packages=new Set<string>();
  const aliases=new Map<string,{base:string;paths:Record<string,string[]>}>();
  for(const f of context.files) {
    if(/(^|\/)(?:package|tsconfig|jsconfig)\.json$/.test(f.path))scopes.add(path.dirname(f.path));
    if(path.basename(f.path)==="package.json")packages.add(path.dirname(f.path));
    if(f.path.endsWith("tsconfig.json") || f.path.endsWith("jsconfig.json")) {
      const opts=ts.parseConfigFileTextToJson(f.path,await context.readFile(f)).config?.compilerOptions;
      if(opts && typeof opts.paths==="object" && opts.paths) {
        const dir=path.dirname(f.path);
        aliases.set(dir,{base:path.join(dir,typeof opts.baseUrl==="string"?opts.baseUrl:"."),paths:opts.paths});
      }
    }
    if(isTestSource(f.path) || /\.(?:stories|story|spec|test)\.[jt]sx?$/.test(f.path))continue;
    if([".graphql",".gql"].includes(f.extension))docs.push(...documents(await context.readFile(f),f.path));
    if(!/^\.[jt]sx?$/.test(f.extension) || /(?:\.d\.ts$|(?:^|\/)__generated__\/|\.min\.js$)/.test(f.path))continue;
    const text=await context.readFile(f);
    if(!/export|import|require|fetch|\.use(?:Infinite|Suspense)?(?:Query|Mutation)\s*\(|\.(?:get|post|put|delete|patch|head|options)\s*\(/i.test(text))continue;
    mods.set(f.path,readModule(f.path,text,docs));
  }
  const sources=new Map<string,string|undefined>();
  function resolve(file:string,spec:string) {
    const dir=path.dirname(file), key=dir+"\0"+spec;
    if(sources.has(key))return sources.get(key);
    const paths:string[]=[];
    if(spec.startsWith("."))paths.push(path.join(dir,spec));
    else for(let parent=dir;;parent=path.dirname(parent)) {
      const config=aliases.get(parent);
      if(config) {
        const patterns=Object.keys(config.paths).filter(p=>p===spec || (p.endsWith("*") && spec.startsWith(p.slice(0,-1))));
        const pattern=patterns.sort((a,b)=>b.length-a.length)[0];
        const entries=pattern && config.paths[pattern];
        if(Array.isArray(entries))for(const entry of entries)if(typeof entry==="string")
          paths.push(path.join(config.base,entry.replace("*",spec.slice(pattern.length-1))));
        break;
      }
      if(parent===path.dirname(parent))break;
    }
    for(const raw of paths)for(const ext of ["",".ts",".tsx",".js",".jsx","/index.ts","/index.tsx","/index.js","/index.jsx"]) {
      const candidate=(ext?raw.replace(/\.jsx?$/,""):raw)+ext;
      if(mods.has(candidate)){sources.set(key,candidate);return candidate;}
    }
    sources.set(key,undefined);
  }
  function symbol(file:string,name:string,seen=new Set<string>()):Unit|undefined {
    const id=file+"\0"+name;
    const mod=mods.get(file);
    if(!mod || seen.has(id))return;
    seen.add(id);
    const ref=mod.exports.get(name);
    if(ref) {
      if(!ref.file && mod.locals.has(ref.name))return mod.locals.get(ref.name);
      const imp=ref.file?ref:mod.imports.get(ref.name);
      if(imp)return symbol(resolve(file,imp.file)??"",imp.name,seen);
      return;
    }
    if(name==="default")return;
    const choices=new Set<Unit>();
    for(const star of mod.stars) {
      const choice=symbol(resolve(file,star)??"",name,seen);
      if(choice)choices.add(choice);
    }
    if(choices.size===1)return [...choices][0];
  }
  function scope(file:string,roots=scopes) {
    for(let dir=path.dirname(file);;dir=path.dirname(dir))if(roots.has(dir) || dir===path.dirname(dir))return dir;
  }
  const documentsByHook=new Map<string,Document[]>();
  for(const d of docs)if(d.name) {
    const hook=scope(d.file)+"\0use"+up(d.name)+d.operation;
    const list=documentsByHook.get(hook)??[];
    list.push(d);documentsByHook.set(hook,list);
  }
  // Code generators commonly normalize trailing acronyms (URL -> Url).
  // Never case-fold the server field. Restore it from a unique local document.
  const folded=new Map<string,Document[]|undefined>();
  for(const [key,list] of documentsByHook) {
    const at=key.indexOf("\0")+1;
    const alias=key.slice(0,at)+key.slice(at).toLowerCase();
    folded.set(alias,folded.has(alias)?undefined:list);
  }
  function binding(u:Unit,name:string) {
    const mod=mods.get(u.file)!;
    const ref=mod.imports.get(name);
    return ref?symbol(resolve(u.file,ref.file)??"",ref.name):mod.locals.get(name);
  }
  function bridges(unit:Unit,factory:string,label:string) {
    const provider=binding(unit,factory);
    if(!provider?.map)return;
    const mapping=binding(provider,provider.map.name);
    const route=mapping?.routes?.get(label);
    if(!mapping || !route)return;
    const adapter=binding(mapping,route.name);
    if(!adapter)return;
    const calls=new Map<Unit,number>([[adapter,adapter.line]]);
    for(const use of adapter.uses) {
      const helper=binding(adapter,use.name);
      if(helper?.operations && !calls.has(helper))calls.set(helper,use.line);
    }
    const results=[...calls].flatMap(([owner,called])=>(owner.operations??[]).flatMap(({hook,line})=>{
      const prefix=scope(owner.file)+"\0";
      const found=documentsByHook.get(prefix+hook)??folded.get(prefix+hook.toLowerCase());
      if(!found || new Set(found.map(d=>d.file)).size!==1)return [];
      return found.map(d=>({
        provider:{file:provider.file,line:provider.map!.line},mapping:{file:mapping.file,line:route.line},
        adapter:{file:adapter.file,name:adapter.name,line:owner===adapter?line:called},
        helper:owner===adapter?undefined:{file:owner.file,name:owner.name,line},
        label:d.label,document:{file:d.file,line:d.line},
      }));
    }));
    return results.length?results:undefined;
  }
  const units=[...mods.values()].flatMap(m=>[...m.locals.values()]);
  const position=new Map(units.map((u,i)=>[u,i]));
  const parents=new Map<number,number[]>();
  const keep=new Set<number>();
  for(const [i,u] of units.entries()) {
    const mod=mods.get(u.file)!;
    const resolveLocal=(name:string)=>binding(u,name);
    for(const site of u.sites??[]){
      const client=resolveLocal(site.root)?.rest;
      if(client)(u.contractCalls??=[]).push({package:client.package,path:[client.name,...site.path],
        via:[site.root,...site.path].join("."),line:site.line,wrapped:client.wrapped});
    }
    for(const req of u.requests)if(req.factory)req.bridges=bridges(u,req.factory.name,req.label);
    for(const use of u.uses) {
      const ref=mod.imports.get(use.name);
      const target=resolveLocal(use.name);
      if(target) {
        const wrapped=use.wrapped && target.rendersArgument ? resolveLocal(use.wrapped):undefined;
        for(const dependency of wrapped?[target,wrapped]:[target]) {
          const to=position.get(dependency)!;
          u.calls.push({to,line:use.line});
          const list=parents.get(to)??[];
          list.push(i);parents.set(to,list);
        }
      } else if(ref) {
        const hook=ref.name.replace(/LazyQuery$/,"Query");
        const match=/^use([A-Z]\w*?)(Query|Mutation|Subscription)$/.exec(hook);
        if(!match)continue;
        const prefix=scope(u.file)+"\0";
        const found=documentsByHook.get(prefix+hook)??folded.get(prefix+hook.toLowerCase());
        if(found && new Set(found.map(d=>d.file)).size===1) {
          for(const d of found)u.requests.push({source:"document",label:d.label,line:use.line,via:ref.name,document:{file:d.file,line:d.line}});
        } else if(/graphql|generated|apollo/i.test(ref.file)) {
          u.requests.push({source:"hook",label:match[2]+" "+match[1][0].toLowerCase()+match[1].slice(1),line:use.line,via:ref.name});
        }
      }
    }
    if(u.requests.length || u.contractCalls?.length)keep.add(i);
  }
  for(const id of keep)for(const parent of parents.get(id)??[])keep.add(parent);
  const ids=new Map([...keep].map((id,i)=>[id,i]));
  return [...keep].map(i=>{
    const {name,file,line,terms,component,requests,calls}=units[i];
    const dir=scope(file,packages);
    return {name,file,contractCalls:units[i].contractCalls,scope:dir==="."?undefined:dir,line,terms,component,requests,calls:calls.filter(c=>keep.has(c.to)).map(c=>({...c,to:ids.get(c.to)!}))};
  });
}
