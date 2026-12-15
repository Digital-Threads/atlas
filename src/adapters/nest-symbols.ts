import { isBuiltin } from "node:module";
import { Node, SyntaxKind, VariableDeclarationKind, type ClassDeclaration, type SourceFile } from "ts-morph";
import type { MethodGap } from "../core/types.js";
import { isTestSource } from "./nest-applications.js";

type Match = { declaration: ClassDeclaration; gap?:never } | { declaration?:never; gap:MethodGap };
const unresolved:Match={gap:{kind:"unresolved"}};
const ambiguous:Match={gap:{kind:"ambiguous"}};

// Resolve from the importing file. A project's only class with the same name
// can still be unrelated (for example, an SDK class and a local wrapper).
export function nestSymbols(files:Map<SourceFile,string>, packages:Set<string>) {
  const cache=new Map<SourceFile, Map<string, Match | undefined>>();
  function inspect(source:SourceFile, name:string, exported:boolean, stack:Set<SourceFile>):Match|undefined {
    const file=files.get(source);
    if (!file || isTestSource(file) || stack.size>=32) return unresolved;
    if (stack.has(source)) return;
    const path=new Set(stack).add(source);
    const matches:Match[]=[];
    const declarations=source.getClasses().filter(c=>name==="default" ? c.isDefaultExport() :
      c.getName()===name && (!exported || c.hasExportKeyword() && !c.hasDefaultKeyword()));
    for (const declaration of declarations) matches.push({declaration});
    for (const d of [...source.getInterfaces(),...source.getTypeAliases()]) {
      if (d.getName()!==name || (exported && !d.hasExportKeyword())) continue;
      matches.push({gap:{kind:"interface",file,startLine:d.getStartLineNumber()}});
    }
    if (!exported) {
      for (const entry of source.getImportDeclarations()) {
        const named=entry.getNamedImports().find(n=>(n.getAliasNode()?.getText() ?? n.getName())===name);
        if (!named && entry.getDefaultImport()?.getText()!==name) continue;
        const target=entry.getModuleSpecifierSourceFile();
        const specifier=entry.getModuleSpecifierValue();
        const pkg=specifier.split("/").slice(0,specifier.startsWith("@")?2:1).join("/");
        if (target && files.has(target)) {
          const hit=inspect(target,named?.getName() ?? "default",true,path);
          matches.push(hit ?? unresolved);
        } else if (packages.has(pkg) || isBuiltin(specifier)) {
          matches.push({gap:{kind:"external",package:pkg,file,startLine:entry.getStartLineNumber()}});
        } else matches.push(unresolved);
      }
    } else {
      const stars:SourceFile[]=[];
      for (const entry of source.getExportDeclarations()) {
        const items=entry.getNamedExports();
        const named=items.find(n=>(n.getAliasNode()?.getText() ?? n.getName())===name);
        if (!named && (items.length || name==="default" || !entry.isNamespaceExport() || entry.getNamespaceExport())) continue;
        const target=entry.getModuleSpecifierSourceFile();
        if (named) {
          const hit=target ? inspect(target,named.getName(),true,path) :
            !entry.getModuleSpecifier() && inspect(source,named.getName(),false,stack);
          matches.push(hit || unresolved);
        } else if (target && files.has(target)) stars.push(target);
      }
      if (!matches.length) for (const star of stars) {
        const hit=inspect(star,name,true,path);
        if (hit && !matches.some(m=>m.declaration && m.declaration===hit.declaration)) matches.push(hit);
      }
    }
    return matches.length>1 ? ambiguous : matches[0];
  }
  return (source:SourceFile,name:string)=>{
    let symbols=cache.get(source);
    if (!symbols) {symbols=new Map();cache.set(source,symbols);}
    if (!symbols.has(name)) symbols.set(name,inspect(source,name,false,new Set()));
    return symbols.get(name);
  };
}

export type NestSymbols=ReturnType<typeof nestSymbols>;

// Include plain TypeScript classes only when explicitly referenced by a
// constructor, class provider or base type, without indexing every helper.
export function referencedClasses(owner:ClassDeclaration, lookup:NestSymbols) {
  const refs=new Set<string>();
  for (const ctor of owner.getConstructors()) for (const param of ctor.getParameters()) {
    const type=param.getTypeNode();
    if (Node.isTypeReference(type) && Node.isIdentifier(type.getTypeName())) refs.add(type.getTypeName().getText());
  }
  const base=owner.getExtends()?.getExpression();
  if (Node.isIdentifier(base)) refs.add(base.getText());
  const moduleArg=owner.getDecorator("Module")?.getArguments()[0];
  const prop=moduleArg && Node.isObjectLiteralExpression(moduleArg) && moduleArg.getProperty("providers");
  const providers=prop && Node.isPropertyAssignment(prop) && prop.getInitializer();
  if (providers && Node.isArrayLiteralExpression(providers)) for (const provider of providers.getElements()) {
    if (!Node.isObjectLiteralExpression(provider)) continue;
    const field=provider.getProperty("useClass") ?? provider.getProperty("useExisting");
    const value=field && Node.isPropertyAssignment(field) && field.getInitializer();
    if (value && Node.isIdentifier(value)) refs.add(value.getText());
    const factory=provider.getProperty("useFactory");
    if (Node.isPropertyAssignment(factory)) {
      const implementation=factoryClass(factory.getInitializer(),lookup);
      if (implementation) refs.add(implementation);
    }
  }
  return [...refs].flatMap(name=>lookup(owner.getSourceFile(),name)?.declaration ?? []);
}

// Follow one unconditional return and at most one local static factory.
// Types alone, mutable variables and alternate returns are not evidence.
export function factoryClass(value:Node|undefined, lookup:NestSymbols):string|undefined {
  if (!(Node.isArrowFunction(value) || Node.isFunctionExpression(value))) return;
  function result(body:Node|undefined):Node|undefined {
    if (!body) return;
    if (!Node.isBlock(body)) return body;
    const last=body.getStatements().at(-1);
    if (!Node.isReturnStatement(last) || body.getDescendantsOfKind(SyntaxKind.ReturnStatement).length!==1) return;
    let expr=last.getExpression();
    if (Node.isIdentifier(expr)) {
      const variable=body.getVariableDeclaration(expr.getText());
      if (variable?.getVariableStatement()?.getDeclarationKind()!==VariableDeclarationKind.Const) return;
      expr=variable.getInitializer();
    }
    return Node.isAwaitExpression(expr) ? expr.getExpression() : expr;
  }
  function local(ref:Node) {
    if (!Node.isIdentifier(ref)) return;
    const symbols=ref.getSymbol()?.getDeclarations();
    const item=symbols?.length===1 && symbols[0];
    if (!item || !(Node.isClassDeclaration(item) || Node.isImportSpecifier(item) || Node.isImportClause(item))) return;
    return lookup(ref.getSourceFile(),ref.getText())?.declaration;
  }
  const expr=result(value.getBody());
  if (Node.isNewExpression(expr)) {
    const ref=expr.getExpression();
    if (local(ref)) return ref.getText();
  }
  if (!Node.isCallExpression(expr)) return;
  const access=expr.getExpression();
  if (!Node.isPropertyAccessExpression(access)) return;
  const receiver=access.getExpression();
  const cls=local(receiver);
  if (!cls) return;
  const method=cls.getStaticMethod(access.getName());
  const created=result(method?.getBody());
  if (Node.isNewExpression(created) && local(created.getExpression())===cls) return receiver.getText();
}
