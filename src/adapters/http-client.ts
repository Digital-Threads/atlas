import { Node, SyntaxKind, VariableDeclarationKind, type CallExpression, type ClassDeclaration, type SourceFile } from "ts-morph";
import type { SourceLocation, WorkspaceLink } from "../core/types.js";
import { isTestSource } from "./nest-applications.js";

type Files = Map<SourceFile,string>;
type Owner = {declaration:ClassDeclaration; constructorTypes:Map<string,string>};
type Configuration = NonNullable<WorkspaceLink["configuration"]>;
type Address = {text:string; configuration?:Configuration; dynamic?:boolean};

function location(node:Node,files:Files):SourceLocation {
  return {file:files.get(node.getSourceFile())!,startLine:node.getStartLineNumber(),endLine:node.getEndLineNumber()};
}

function literal(node?:Node) {
  if (node && (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node))) return node.getLiteralText();
}

// Refuse indeterminate options, including spreads that could override the field.
function property(obj:Node|undefined,name:string):Node|null|undefined {
  if (!obj) return;
  if (!Node.isObjectLiteralExpression(obj)) return null;
  let result:Node|undefined;
  for(const prop of obj.getProperties()) {
    if (Node.isSpreadAssignment(prop) || Node.isComputedPropertyName(prop.getNameNode())) return null;
    if (prop.getName().replace(/^['"]|['"]$/g,"")!==name) continue;
    if (result || !Node.isPropertyAssignment(prop)) return null;
    result=prop.getInitializer();
  }
  return result;
}

function env(node:Node) {
  let key:string|undefined;
  if (Node.isPropertyAccessExpression(node) && node.getExpression().getText()==="process.env") key=node.getName();
  if (Node.isElementAccessExpression(node) && node.getExpression().getText()==="process.env") key=literal(node.getArgumentExpression());
  if (key && /^[A-Z][A-Z0-9_]*$/.test(key)) {
    const local=node.getFirstDescendantByKind(SyntaxKind.Identifier)?.getSymbol()?.getDeclarations() ?? [];
    if (!local.some(d=>!d.getSourceFile().isDeclarationFile())) return key;
  }
}

function imported(source:SourceFile,name:string,pkg:string) {
  return source.getImportDeclarations().some(i=>i.getModuleSpecifierValue()===pkg && !i.isTypeOnly() &&
    i.getNamedImports().some(n=>!n.isTypeOnly() && n.getName()===name && !n.getAliasNode()));
}

// This is evidence of a declaration only. It is never used to choose the
// receiving project. A config key and an environment variable are distinct clients.
const definitions=new WeakMap<Files,Map<string,Array<{variable?:string;definition:SourceLocation}>>>();
function declarations(files:Files) {
  const previous=definitions.get(files);
  if (previous) return previous;
  const result=new Map<string,Array<{variable?:string;definition:SourceLocation}>>();
  definitions.set(files,result);
  for (const [source,file] of files) {
    if (isTestSource(file) || !source.getFullText().includes("registerAs") || !imported(source,"registerAs","@nestjs/config")) continue;
    for (const call of source.getDescendantsOfKind(SyntaxKind.CallExpression)) {
      if (call.getExpression().getText()!=="registerAs") continue;
      const [name,fn]=call.getArguments();
      const prefix=literal(name);
      if (!prefix || !fn || !Node.isArrowFunction(fn)) continue;
      let body:Node=fn.getBody();
      if (Node.isParenthesizedExpression(body)) body=body.getExpression();
      if (!Node.isObjectLiteralExpression(body)) continue;
      for (const field of body.getProperties()) {
        if (!Node.isPropertyAssignment(field)) continue;
        const short=field.getName().replace(/^['"]|['"]$/g,"");
        const key=prefix+"."+short;
        const value=property(body,short);
        const entries=result.get(key) ?? [];
        entries.push({variable:value ? env(value) : undefined,definition:location(field,files)});
        result.set(key,entries);
      }
    }
  }
  return result;
}

// Follow a single local const or an immutable field, never a name in another
// scope. Compiler declarations are limited to source files in this scan.
function initializer(node:Node,owner:Owner,files:Files):Node|undefined {
  if (Node.isIdentifier(node)) {
    const declarations=node.getSymbol()?.getDeclarations();
    if (declarations?.length!==1) return;
    const decl=declarations[0];
    if (Node.isVariableDeclaration(decl) && files.has(decl.getSourceFile()) &&
        decl.getVariableStatement()?.getDeclarationKind()===VariableDeclarationKind.Const) return decl.getInitializer();
  }
  if (!Node.isPropertyAccessExpression(node) || node.getExpression().getKind()!==SyntaxKind.ThisKeyword) return;
  const field=owner.declaration.getProperty(node.getName());
  if (!field || field.isStatic()) return;
  const assignments=owner.declaration.getDescendantsOfKind(SyntaxKind.BinaryExpression)
    .filter(expr=>expr.getLeft().getText()===node.getText() && expr.getOperatorToken().getKind()===SyntaxKind.EqualsToken);
  if (!assignments.length && field.isReadonly()) return field.getInitializer();
  if (field.getInitializer() || assignments.length!==1) return;
  const statement=assignments[0].getParent();
  const body=statement?.getParent();
  if (Node.isExpressionStatement(statement) && Node.isBlock(body) && Node.isConstructorDeclaration(body.getParent()))
    return assignments[0].getRight();
}

function address(node:Node|undefined,owner:Owner,files:Files,depth=0):Address|undefined {
  if (!node || depth>12) return;
  const follow=(n:Node|undefined)=>address(n,owner,files,depth+1);
  const text=literal(node);
  if (text!==undefined) return {text};
  if (Node.isParenthesizedExpression(node) || Node.isAsExpression(node) || Node.isNonNullExpression(node))
    return follow(node.getExpression());
  const variable=env(node);
  if (variable) return {text:"",configuration:{key:"env:"+variable,variable,...location(node,files)}};
  if (Node.isCallExpression(node)) {
    const receiver=node.getExpression().getText().match(/^this\.(\w+)\.(?:get|getOrThrow)$/)?.[1];
    const key=literal(node.getArguments()[0]);
    if (!receiver || owner.constructorTypes.get(receiver)!=="ConfigService" ||
        !imported(node.getSourceFile(),"ConfigService","@nestjs/config") || !key ||
        !/^[A-Za-z_][\w.-]*$/.test(key) || node.getArguments().length!==1) return;
    const entries=key.includes(".") ? declarations(files).get(key) : undefined;
    const definition=entries?.length===1 && entries[0].variable ? entries[0] : undefined;
    return {text:"",configuration:{key:"config:"+key,...location(node,files),...definition}};
  }
  if (Node.isTemplateExpression(node)) {
    const [first,...more]=node.getTemplateSpans();
    const head=node.getHead().getLiteralText();
    if (/[?#]/.test(head)) return {text:head};
    if (/^https?:\/\/[^/\s@]+?\/.*$/i.test(head)) return {text:head,dynamic:true};
    if (head || !first) return;
    const base=follow(first.getExpression());
    const suffix=first.getLiteral().getLiteralText();
    if (base && (!more.length || /[?#]/.test(suffix))) return {...base,text:base.text+suffix};
    if (base && suffix.startsWith("/")) return {...base,text:base.text+suffix,dynamic:true};
    return;
  }
  if (Node.isBinaryExpression(node) && node.getOperatorToken().getKind()===SyntaxKind.PlusToken) {
    const base=follow(node.getLeft());
    const suffix=literal(node.getRight());
    if (base && /[?#]/.test(base.text)) return base;
    if (base && suffix!==undefined) return {...base,text:base.text+suffix};
    return;
  }
  return follow(initializer(node,owner,files));
}

function factory(receiver:Node,owner:Owner,files:Files) {
  if (!receiver.getSourceFile().getFullText().includes("axios.create")) return;
  const init=initializer(receiver,owner,files);
  if (!init || !Node.isCallExpression(init) || init.getExpression().getText()!=="axios.create") return;
  const axios=init.getSourceFile().getImportDeclarations().find(i=>i.getModuleSpecifierValue()==="axios" &&
    !i.isTypeOnly() && i.getDefaultImport()?.getText()==="axios");
  if (!axios) return;
  const options=init.getArguments()[0];
  const base=property(options,"baseURL");
  return base ? address(base,owner,files) : undefined;
}

function destination(value:Address) {
  const {configuration,text,dynamic}=value;
  const path=text.split(/[?#]/,1)[0];
  if (configuration) {
    if (!path) return {client:configuration.key,path:"…",configuration,dynamic:true,configuredRoot:!dynamic};
    if (!/^\/(?!\/)/.test(path) || /[\\\s]/.test(path) || /(?:^|\/)\.\.?(?:\/|$)/.test(path)) return;
    return {client:configuration.key,path:dynamic?"…":path,configuration,dynamic};
  }
  if (!/^https?:\/\//i.test(path)) return;
  try {
    const url=new URL(path);
    if (!url.username && !url.password) return {client:url.host,path:dynamic?"…":url.pathname,configuration,dynamic};
  } catch { /* Not a statically known HTTP origin. */ }
}

function nativeFetch(call:CallExpression) {
  return !call.getExpression().getSymbol()?.getDeclarations().some(d=>
    !d.getSourceFile().isDeclarationFile() && !Node.isImportClause(d) && !Node.isImportSpecifier(d));
}

// Preserve the source line even when the origin, verb or options are
// computed. Never use an unverified URL as a destination or binding.
export function httpBoundary(call:CallExpression,expression:string,owner:Owner) {
  if (!call.getArguments().length) return;
  if (expression==="fetch" && nativeFetch(call)) {
    const sources=call.getExpression().getSymbol()?.getDeclarations() ?? [];
    if (sources.every(s=>s.getSourceFile().isDeclarationFile() ||
        (Node.isImportClause(s) && s.getParent().asKind(SyntaxKind.ImportDeclaration)?.getModuleSpecifierValue()==="node-fetch"))) return "fetch";
    return;
  }
  const target=call.getExpression();
  if (!Node.isPropertyAccessExpression(target) || !/^(get|post|put|delete|patch|head|options)$/.test(target.getName())) return;
  const ref=target.getExpression();
  if (!Node.isPropertyAccessExpression(ref) || ref.getName()!=="axiosRef") return;
  const field=ref.getExpression();
  if (Node.isPropertyAccessExpression(field) && field.getExpression().getKind()===SyntaxKind.ThisKeyword &&
      owner.constructorTypes.get(field.getName())==="HttpService" &&
      imported(owner.declaration.getSourceFile(),"HttpService","@nestjs/axios")) return "axiosRef."+target.getName();
}

// Keep a wrapper only when both arguments of a single fetch can be
// traced through the same destructured parameter in this class.
function forwardedFetch(call:CallExpression,expression:string,owner:Owner,files:Files) {
  const name=expression.match(/^this\.(\w+)$/)?.[1];
  const [arg]=call.getArguments();
  if(!name || !arg || !Node.isObjectLiteralExpression(arg) || call.getArguments().length!==1) return;
  const url=property(arg,"url");
  const verb=literal(property(arg,"method") ?? undefined)?.toUpperCase();
  if(!url || !verb || !/^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)$/.test(verb)) return;
  const method=owner.declaration.getMethod(name);
  if(!method || method.isStatic() || method.getParameters().length!==1) return;
  const body=method.getBody();
  if(!body || !Node.isBlock(body)) return;
  const variable=body.getStatements()[0];
  if(!variable || !Node.isVariableStatement(variable) || variable.getDeclarationKind()!==VariableDeclarationKind.Const) return;
  const decl=variable.getDeclarations()[0];
  const source=decl?.getInitializer(), pattern=decl?.getNameNode();
  if(!source || !Node.isIdentifier(source) || source.getSymbol()?.getDeclarations()[0]!==method.getParameters()[0] ||
    !pattern || !Node.isObjectBindingPattern(pattern)) return;
  const field=(key:string)=>pattern.getElements().find(n=>!n.getPropertyNameNode() && !n.getInitializer() && !n.getDotDotDotToken() && n.getName()===key);
  const urlField=field("url"), methodField=field("method");
  if(!urlField || !methodField) return;
  const requests=body.getDescendantsOfKind(SyntaxKind.CallExpression).filter(n=>n.getExpression().getText()==="fetch");
  if(requests.length!==1 || !nativeFetch(requests[0])) return;
  const [input,options]=requests[0].getArguments();
  if(!input || !Node.isIdentifier(input) || input.getSymbol()?.getDeclarations()[0]!==urlField ||
     !options || !Node.isObjectLiteralExpression(options)) return;
  const keys=options.getProperties();
  if(keys.some(key=>Node.isSpreadAssignment(key) || Node.isComputedPropertyName(key.getNameNode())))return;
  const fields=keys.filter(n=>!Node.isSpreadAssignment(n) && n.getName().replace(/^['"]|['"]$/g,"")==="method");
  const value=fields[0];
  if(fields.length!==1 || !Node.isShorthandPropertyAssignment(value) ||
     value.getValueSymbol()?.getDeclarations()[0]!==methodField) return;
  const resolved=address(url,owner,files);
  const target=resolved && destination(resolved);
  if(target) return {...target,verb,protocol:"http" as const,transportSite:location(requests[0],files)};
}

export function httpRequest(call:CallExpression,expression:string,owner:Owner,files:Files) {
  const [input,options,extra]=call.getArguments();
  if (!input) return;
  let verb:string;
  let base:Address|undefined;
  if (expression==="fetch") {
    if (!nativeFetch(call)) return;
    const method=property(options,"method");
    if (method===null) return;
    verb=method ? literal(method)?.toUpperCase() ?? "" : "GET";
    if (!/^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)$/.test(verb)) return;
  } else {
    const wrapper=forwardedFetch(call,expression,owner,files);
    if(wrapper) return wrapper;
    const target=call.getExpression();
    if (!Node.isPropertyAccessExpression(target) || !/^(get|post|put|delete|patch|head|options)$/.test(target.getName())) return;
    verb=target.getName().toUpperCase();
    const receiver=target.getExpression();
    const name=receiver.getText();
    if (["axios","got","request"].includes(name)) {
      if (receiver.getSymbol()?.getDeclarations().some(d=>!d.getSourceFile().isDeclarationFile() &&
          !Node.isImportClause(d) && !Node.isImportSpecifier(d))) return;
    } else {
      const axiosRef=name.match(/^this\.(\w+)\.axiosRef$/)?.[1];
      const field=axiosRef ?? name.match(/^this\.(\w+)$/)?.[1];
      const type=field && owner.constructorTypes.get(field);
      if (axiosRef && (type!=="HttpService" || !imported(owner.declaration.getSourceFile(),"HttpService","@nestjs/axios"))) return;
      if (!type || !/^(HttpService|HttpClient|AxiosInstance|Axios|Got|Request)$/.test(type)) {
        base=factory(receiver,owner,files);
        if (!base) return;
      }
    }
    if (base && property(["POST","PUT","PATCH"].includes(verb)?extra:options,"baseURL")!==undefined) return;
  }
  const url=address(input,owner,files);
  if (!url) return;
  let value=url;
  if (base && !url.configuration && !/^https?:\/\//i.test(url.text)) {
    if (url.text.startsWith("//") || /[?#]/.test(base.text) || base.dynamic) return;
    value={...base,dynamic:url.dynamic,text:base.text.replace(/\/$/,"")+"/"+url.text.replace(/^\//,"")};
  }
  const target=destination(value);
  if (!target) return;
  return {...target,verb,protocol:"http" as const,transportSite:undefined};
}
