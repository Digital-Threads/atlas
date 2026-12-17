import { lstat, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { installedPackage } from "./installed.js";
import { ts } from "ts-morph";
import type { GrpcConstant } from "../core/types.js";
import { ignoredDirectory, readIgnore } from "../scanner/file-scanner.js";
import type { Excluded } from "../scanner/exclusions.js";

// A named, ignored generator output can supply service names and unary registrations only. Never add its
// contents to the ordinary scanner, source excerpts or the file manifest.
export async function readGrpcDeclarations(root:string, paths:string[], excluded:Excluded) {
  const ignored=await readIgnore(root);
  const result:GrpcConstant[]=[];
  for (const file of [...new Set(paths)].sort()) {
    if (file.startsWith("package:")) {
      result.push(...await installedDeclarations(root,file.slice(8),excluded));
      continue;
    }
    if (!/^(?:[\w@-][\w@.-]*\/)*[\w@-][\w@.-]*\.ts$/.test(file) ||
        !ignored.ignores(file) || excluded(file)) throw new Error("Invalid declaration path");
    const parts=file.split("/");
    let path=root;
    for (const [i,part] of parts.entries()) {
      if (ignoredDirectory(part.toLowerCase())) throw new Error("Excluded directory");
      path=resolve(path,part);
      const stat=await lstat(path);
      if (i<parts.length-1 ? !stat.isDirectory() : !stat.isFile() || stat.size>1024*1024) {
        throw new Error("Expected a local TypeScript file");
      }
    }
    const source=ts.createSourceFile(file,await readFile(path,"utf8"),ts.ScriptTarget.Latest);
    const registrations=unaryRegistrations(source);
    const names=new Set<string>();
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const item of statement.declarationList.declarations) {
        if (!ts.isIdentifier(item.name) || !/^[A-Z][A-Z0-9_]*_SERVICE_NAME$/.test(item.name.text)) continue;
        const name=item.name.text;
        if (names.has(name)) throw new Error("Ambiguous service name");
        names.add(name);
        if (!(statement.declarationList.flags & ts.NodeFlags.Const) ||
            !statement.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword) ||
            !item.initializer || !ts.isStringLiteral(item.initializer) ||
            !/^[A-Za-z_][A-Za-z0-9_]*$/.test(item.initializer.text)) continue;
        result.push({file,name,service:item.initializer.text,controller:registrations.get(item.initializer.text),startLine:source.getLineAndCharacterOfPosition(item.getStart(source)).line+1});
      }
    }
    if (!result.some(c=>c.file===file)) throw new Error("No literal gRPC service names");
  }
  return result;
}

// Read the generated decorator, never execute it. A similarly named class or
// service constant alone says nothing about which unary methods are exposed.
function unaryRegistrations(source:ts.SourceFile, exported?:Set<string>) {
  const result=new Map<string,NonNullable<GrpcConstant["controller"]>>();
  const hasDecorator=source.statements.some(s=>{
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier) ||
        s.moduleSpecifier.text!=="@nestjs/microservices" || s.importClause?.isTypeOnly) return false;
    const imports=s.importClause?.namedBindings;
    return imports && ts.isNamedImports(imports) && imports.elements.some(e=>
      !e.isTypeOnly && !e.propertyName && e.name.text==="GrpcMethod");
  });
  if (!hasDecorator) return result;
  for (const fn of source.statements) {
    if (!ts.isFunctionDeclaration(fn) || !fn.name || fn.parameters.length || !fn.body ||
        !(exported?.has(fn.name.text) || fn.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword))) continue;
    const [ret]=fn.body.statements;
    if (fn.body.statements.length!==1 || !ts.isReturnStatement(ret) || !ret.expression ||
        !ts.isFunctionExpression(ret.expression) || ret.expression.parameters.length!==1 ||
        ret.expression.parameters[0].name.getText(source)!=="constructor") continue;
    const [list,next]=ret.expression.body.statements;
    const loop=list && ts.isForOfStatement(list) ? list : next;
    if (!loop || !ts.isForOfStatement(loop) || !ts.isBlock(loop.statement) ||
        loop.initializer.getText(source)!=="const method") continue;
    let array:ts.Expression|undefined;
    if (list===loop) array=loop.expression;
    else if (list && ts.isVariableStatement(list) && (list.declarationList.flags & ts.NodeFlags.Const) &&
        loop.expression.getText(source)==="grpcMethods" && list.declarationList.declarations[0].name.getText(source)==="grpcMethods") {
      array=list.declarationList.declarations[0].initializer;
    }
    if (!array || !ts.isArrayLiteralExpression(array)) continue;
    const methods=array.elements.flatMap(m=>ts.isStringLiteral(m) && /^[a-zA-Z_]\w*$/.test(m.text) ? m.text : []);
    if (!methods.length || methods.length!==array.elements.length) continue;
    const statements=loop.statement.statements;
    const last=statements.at(-1);
    if (statements.length!==2 || !last || !ts.isExpressionStatement(last) || !ts.isCallExpression(last.expression)) continue;
    const call=last.expression.expression;
    if (!ts.isCallExpression(call) || call.expression.getText(source)!=="GrpcMethod" ||
        call.arguments.length!==2 || !ts.isStringLiteral(call.arguments[0]) ||
        call.arguments[1].getText(source)!=="method" ||
        last.expression.arguments.map(a=>a.getText(source)).join(",")!=="constructor.prototype[method],method,descriptor") continue;
    const service=call.arguments[0].text;
    if (fn.name.text!==service+"ControllerMethods" || result.has(service)) continue;
    result.set(service,{name:fn.name.text,methods,line:source.getLineAndCharacterOfPosition(last.getStart(source)).line+1});
  }
  return result;
}

// Explicit package subpath only. Resolve a single exported file below a real
// installed directory. No module execution or unrestricted dependency walk.
async function installedDeclarations(root:string,specifier:string,excluded:Excluded) {
  const match=specifier.match(/^((?:@[\w.-]+\/)?[\w.-]+)\/([\w.-]+(?:\/[\w.-]+)*)$/);
  if (!match || specifier.split("/").some(part=>part==="." || part==="..")) throw new Error("Invalid gRPC import");
  const [,name,path]=match;
  const pkg=await installedPackage(root,name,excluded);
  if (!pkg || !pkg.exports || typeof pkg.exports!=="object") throw new Error("Missing package export");
  const subpath="./"+path;
  const entries=Object.entries(pkg.exports).filter(([key])=>key===subpath ||
    (key.endsWith("/*") && subpath.startsWith(key.slice(0,-1))));
  if (entries.length!==1) throw new Error("Expected a unique gRPC export");
  const [key,branches]=entries[0];
  const selected=branches?.import ?? branches;
  const template=selected?.default ?? selected;
  if (typeof template!=="string" || !template.startsWith("./")) throw new Error("Unsupported gRPC export");
  const relative=template.slice(2).replace("*",subpath.slice(key.length-1));
  if (!/^[\w./-]+\.mjs$/.test(relative)) throw new Error("Expected an ESM declaration");
  const text=await pkg.read(relative);
  if (!text) throw new Error("Unreadable declaration");
  const file="node_modules/"+name+"/"+relative;
  const source=ts.createSourceFile(file,text,ts.ScriptTarget.Latest);
  const exported=new Set<string>();
  for (const stmt of source.statements) {
    if (!ts.isExportDeclaration(stmt) || stmt.isTypeOnly || stmt.moduleSpecifier || !stmt.exportClause ||
        !ts.isNamedExports(stmt.exportClause)) continue;
    for (const e of stmt.exportClause.elements) if (!e.propertyName && !e.isTypeOnly) exported.add(e.name.text);
  }
  const handlers=unaryRegistrations(source,exported);
  const constants:GrpcConstant[]=[];
  for(const stmt of source.statements) {
    if (!ts.isVariableStatement(stmt) || !(stmt.declarationList.flags & ts.NodeFlags.Const)) continue;
    const direct=stmt.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword);
    for (const decl of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || (!direct && !exported.has(decl.name.text)) ||
          !/^[A-Z][A-Z0-9_]*_SERVICE_NAME$/.test(decl.name.text) || !decl.initializer ||
          !ts.isStringLiteral(decl.initializer) || !/^[a-zA-Z_]\w*$/.test(decl.initializer.text)) continue;
      const service=decl.initializer.text;
      constants.push({file,specifier,name:decl.name.text,service,controller:handlers.get(service),
        startLine:source.getLineAndCharacterOfPosition(decl.getStart(source)).line+1});
    }
  }
  if (!constants.length || new Set(constants.map(c=>c.name)).size!==constants.length)
    throw new Error("No unique service names");
  return constants;
}
