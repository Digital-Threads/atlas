import { createHash } from "node:crypto";
import { Node, SyntaxKind, type CallExpression, type SourceFile } from "ts-morph";
import type { GrpcClientRegistration } from "../core/types.js";
import { staticValue, strings } from "./nest-operations.js";

function nestMember(node:Node|undefined,owner:string,member:string) {
  if(!Node.isPropertyAccessExpression(node) || node.getName()!==member || node.hasQuestionDotToken())return false;
  const ref=node.getExpression();
  if(!Node.isIdentifier(ref))return false;
  const declarations=ref.getSymbol()?.getDeclarations();
  const spec=declarations?.length===1 ? declarations[0] : undefined;
  return Node.isImportSpecifier(spec) && spec.getName()===owner && !spec.isTypeOnly() &&
    !spec.getImportDeclaration().isTypeOnly() && spec.getImportDeclaration().getModuleSpecifierValue()==="@nestjs/microservices";
}

// A conditional spread of unrelated options (e.g. timeouts) cannot
// override a URL. Unknown spreads and computed keys remain ambiguous.
function excludesKey(spread:Node,key:string) {
  const value=Node.isParenthesizedExpression(spread)?spread.getExpression():spread;
  const branch=Node.isBinaryExpression(value) && value.getOperatorToken().getKind()===SyntaxKind.AmpersandAmpersandToken
    ? value.getRight() : value;
  return Node.isObjectLiteralExpression(branch) && branch.getProperties().every(p=>
    !Node.isSpreadAssignment(p) && Node.isIdentifier(p.getNameNode()) && p.getName()!==key);
}

function field(value:Node|undefined,name:string) {
  if(!Node.isObjectLiteralExpression(value))return;
  const properties=value.getProperties();
  if(properties.some(p=>Node.isSpreadAssignment(p) ? !excludesKey(p.getExpression(),name) : Node.isComputedPropertyName(p.getNameNode())))return;
  const matching=properties.filter(p=>!Node.isSpreadAssignment(p) && p.getName()===name);
  if(matching.length===1 && Node.isPropertyAssignment(matching[0]))return matching[0].getInitializer();
}

// Accept the built-in process and its Node.js imports, but not a local
// object or parameter named process. Never inspect environment values.
function environmentKey(n:Node) {
  if(!Node.isPropertyAccessExpression(n) && !Node.isElementAccessExpression(n))return;
  const base=n.getExpression();
  if(!Node.isPropertyAccessExpression(base) || base.getName()!=="env")return;
  const root=base.getExpression();
  if(!Node.isIdentifier(root))return;
  const declarations=root.getSymbol()?.getDeclarations()??[];
  const local=declarations.filter(d=>d.getSourceFile()===root.getSourceFile());
  if(local.length){
    const declaration=local[0];
    if(local.length!==1 || (!Node.isNamespaceImport(declaration) && !Node.isImportClause(declaration)))return;
    const source=declaration.getFirstAncestorByKind(SyntaxKind.ImportDeclaration);
    if(!source || source.isTypeOnly() || !["process","node:process"].includes(source.getModuleSpecifierValue()))return;
  } else if(root.getText()!=="process" || declarations.some(d=>!d.getSourceFile().isDeclarationFile()))return;
  const key=Node.isPropertyAccessExpression(n)?n.getName():n.getArgumentExpression();
  const name=typeof key==="string"?key:Node.isStringLiteral(key)?key.getLiteralText():undefined;
  if(name && /^[A-Z_][A-Z_0-9]*$/.test(name))return name;
}

function variableNames(url:Node,factory?:Node) {
  const names=new Set<string>();
  for(const n of [url,...url.getDescendantsOfKind(SyntaxKind.PropertyAccessExpression),...url.getDescendantsOfKind(SyntaxKind.ElementAccessExpression)]){
    const key=environmentKey(n);
    if(key)names.add(key);
  }
  if((Node.isArrowFunction(factory) || Node.isFunctionExpression(factory) || Node.isFunctionDeclaration(factory)) && Node.isCallExpression(url)){
    const getter=url.getExpression();
    const key=url.getArguments()[0];
    if(Node.isPropertyAccessExpression(getter) && ["get","getOrThrow"].includes(getter.getName()) && Node.isStringLiteral(key) &&
       /^[A-Z_][A-Z_0-9]*$/.test(key.getLiteralText()) && factory.getParameters().some(p=>
         p.getSymbol() && p.getSymbol()===getter.getExpression().getSymbol()))names.add(key.getLiteralText());
  }
  return [...names];
}

// A matching variable name embedded in two different URLs says nothing
// about the destination. Restrict shared inferences to direct keys or the
// same local builder fed exclusively by those keys.
function addressShape(url:Node|undefined,variables:string[]) {
  if(!url || !variables.length)return;
  if(environmentKey(url))return "variable";
  if(!Node.isCallExpression(url) || !url.getArguments().length || !url.getArguments().every(environmentKey))return;
  const fn=url.getExpression();
  if(!Node.isIdentifier(fn))return;
  const decl=fn.getSymbol()?.getDeclarations();
  if(decl?.length!==1 || !Node.isFunctionDeclaration(decl[0]) || !decl[0].getBody() ||
     decl[0].getSourceFile()!==url.getSourceFile())return;
  return createHash("sha256").update(decl[0].getText()).update(JSON.stringify(url.getArguments().map(environmentKey))).digest("hex");
}

// Key custom client factories by their declaration, so identically named
// classes in different features cannot borrow each other's address.
export function factoryClient(ref:Node|undefined,files:Map<SourceFile,string>) {
  if(!Node.isIdentifier(ref))return;
  const symbol=ref.getSymbol();
  const decl=(symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations();
  if(decl?.length!==1 || !Node.isClassDeclaration(decl[0]) || decl[0].getMembers().length)return;
  const file=files.get(decl[0].getSourceFile());
  const base=decl[0].getExtends()?.getExpression();
  if(!file || !Node.isCallExpression(base) || base.getArguments().length!==1)return;
  const refs=base.getExpression().getSymbol()?.getDeclarations();
  if(refs?.length!==1 || !Node.isImportSpecifier(refs[0]) || refs[0].getName()!=="CreateGrpcClient" ||
     refs[0].isTypeOnly() || refs[0].getImportDeclaration().isTypeOnly())return;
  const library=refs[0].getImportDeclaration().getModuleSpecifierValue();
  if(!/(?:^|[/-])grpc$/.test(library))return;
  return {library,id:file+"#"+decl[0].getStart(),arg:base.getArguments()[0]};
}

// This records where the URL comes from. It is never sufficient to select
// a handler. Do not run the factory or read any other configuration values.
function customRegistration(call:CallExpression,files:Map<SourceFile,string>):Omit<GrpcClientRegistration,"app">[] {
  const method=call.getExpression();
  if(!Node.isPropertyAccessExpression(method) || method.hasQuestionDotToken() ||
     !["register","registerAsync"].includes(method.getName()))return [];
  const owners=method.getExpression().getSymbol()?.getDeclarations();
  const owner=owners?.length===1?owners[0]:undefined;
  if(!Node.isImportSpecifier(owner) || owner.getName()!=="GrpcModule" || owner.isTypeOnly() ||
     owner.getImportDeclaration().isTypeOnly())return [];
  const config=staticValue(call.getArguments()[0],files);
  const client=field(config,"Client");
  const decl=factoryClient(client,files);
  if(!client || !decl || owner.getImportDeclaration().getModuleSpecifierValue()!==decl.library)return [];
  let options=config;
  const factory=field(config,"useFactory");
  if(method.getName()==="registerAsync"){
    if(!Node.isArrowFunction(factory) || Node.isBlock(factory.getBody()))return [];
    options=staticValue(factory.getBody(),files);
  }
  const url=field(options,"url");
  if(!url)return [];
  const file=files.get(url.getSourceFile());
  if(!file)return [];
  const variables=variableNames(url,factory);
  return [{client:client.getText(),factory:decl.id,packages:strings(field(options,"package"),files),
    variables,file,startLine:url.getStartLineNumber()}];
}

// Resolve declarations by identity, only in files already selected for analysis.
function localDeclaration(ref:Node|undefined,files:Map<SourceFile,string>) {
  if(!Node.isIdentifier(ref))return;
  const symbol=ref.getSymbol();
  const declarations=symbol?.getDeclarations();
  if(!declarations || declarations.length!==1)return;
  const spec=declarations[0];
  if(Node.isImportSpecifier(spec) && (spec.isTypeOnly() || spec.getImportDeclaration().isTypeOnly()))return;
  if(Node.isImportClause(spec) && spec.isTypeOnly())return;
  const resolved=symbol?.getAliasedSymbol()?.getDeclarations() ?? declarations;
  if(resolved.length===1 && files.has(resolved[0].getSourceFile()))return resolved[0];
}

function clientFactory(config:Node|undefined,files:Map<SourceFile,string>) {
  const ref=field(config,"useFactory");
  const klass=field(config,"useClass");
  // An existing injection token can be rebound to another implementation.
  if(field(config,"useExisting") || (ref && klass))return;
  if(ref) {
    const declaration=localDeclaration(ref,files);
    if(Node.isFunctionDeclaration(declaration))return declaration;
    if(Node.isIdentifier(ref) && !Node.isVariableDeclaration(declaration))return;
    return staticValue(ref,files);
  }
  const owner=localDeclaration(klass,files);
  if(!Node.isClassDeclaration(owner) || owner.getExtends() || owner.isAbstract())return;
  const candidates=owner.getInstanceMethods().filter(method=>method.getName()==="createClientOptions");
  const method=candidates[0];
  if(candidates.length===1 && !method.getDecorators().length && !method.getParameters().length)return method;
}

// A conditional return or unknown transport must not fall back to a token-only match.
function factoryResult(factory:Node|undefined) {
  if(!Node.isArrowFunction(factory) && !Node.isFunctionExpression(factory) &&
     !Node.isFunctionDeclaration(factory) && !Node.isMethodDeclaration(factory))return;
  if(!Node.isArrowFunction(factory) && factory.isGenerator())return;
  const body=factory.getBody();
  if(!Node.isBlock(body))return body;
  const statements=body.getStatements();
  if(statements.length===1 && Node.isReturnStatement(statements[0]))return statements[0].getExpression();
}

// staticValue resolves module constants by name. Do not let a factory
// parameter borrow a constant with the same spelling from the outer scope.
function staticInput(value:Node|undefined,factory:Node|undefined):Node|undefined {
  if(!value || !factory)return value;
  if(Node.isAsExpression(value) || Node.isParenthesizedExpression(value) || Node.isSatisfiesExpression(value))
    return staticInput(value.getExpression(),factory);
  // Check the relevant fields of an object individually. An injected
  // settings object in the URL is fine when the package itself is static.
  if(Node.isObjectLiteralExpression(value))return value;
  const ids=Node.isIdentifier(value)?[value]:value.getDescendantsOfKind(SyntaxKind.Identifier);
  if(!ids.some(id=>id.getSymbol()?.getDeclarations().some(d=>factory.containsRange(d.getPos(),d.getEnd()) &&
    d.getSourceFile()===factory.getSourceFile())))return value;
}

export function grpcClientRegistrations(element:Node,files:Map<SourceFile,string>):Omit<GrpcClientRegistration,"app">[] {
  if(!Node.isCallExpression(element))return [];
  const asyncClient=nestMember(element.getExpression(),"ClientsModule","registerAsync");
  if(!asyncClient && !nestMember(element.getExpression(),"ClientsModule","register"))return customRegistration(element,files);
  const value=staticValue(element.getArguments()[0],files);
  const clients=Node.isArrayLiteralExpression(value)?value:staticValue(field(value,"clients"),files);
  if(!Node.isArrayLiteralExpression(clients))return [];
  return clients.getElements().flatMap(item=>{
    const config=staticValue(item,files);
    const names=strings(field(config,"name"),files);
    if(names.length!==1 || !/^[\w.-]+$/.test(names[0]))return [];
    const factory=asyncClient ? clientFactory(config,files) : undefined;
    const provider=asyncClient ? factoryResult(factory) : config;
    const registration=staticValue(staticInput(provider,factory),files);
    const grpc=nestMember(field(registration,"transport"),"Transport","GRPC");
    const options=grpc ? staticValue(staticInput(field(registration,"options"),factory),files) : undefined;
    const packages=strings(staticInput(field(options,"package"),factory),files);
    const url=field(options,"url");
    const source=url ?? config;
    if(!source)return [];
    const file=files.get(source.getSourceFile());
    if(!file)return [];
    const variables=url?variableNames(url,factory):[];
    return [{client:names[0],packages,variables,addressShape:addressShape(url,variables),file,startLine:source.getStartLineNumber()}];
  });
}
