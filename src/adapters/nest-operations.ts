import {decoratorUses} from "./nest-decorators.js";
import { Node, SyntaxKind, VariableDeclarationKind, type MethodDeclaration, type SourceFile } from "ts-morph";

const verbs = new Map(Object.entries({
  Get: "GET", Post: "POST", Put: "PUT", Patch: "PATCH", Delete: "DELETE",
  All: "ALL", Head: "HEAD", Options: "OPTIONS",
}));

// Accept only explicit string members from this file or a named import
// already in the scan. Never evaluate initializers or environment variables.
function enumString(node:Node,files:Map<SourceFile,string>) {
  if(!Node.isPropertyAccessExpression(node) || !Node.isIdentifier(node.getExpression()))return;
  const source=node.getSourceFile();
  const name=node.getExpression().getText();
  let declaration=source.getEnum(name);
  if(!declaration)for(const item of source.getImportDeclarations()){
    const imported=item.getNamedImports().find(n=>(n.getAliasNode()?.getText()??n.getName())===name);
    if(!imported || imported.isTypeOnly() || item.isTypeOnly())continue;
    const target=item.getModuleSpecifierSourceFile();
    if(!target || !files.has(target))return;
    declaration=target.getEnum(imported.getName());
    if(!declaration?.isExported())return;
    break;
  }
  const value=declaration?.getMember(node.getName())?.getInitializer();
  if(value && Node.isStringLiteral(value))return value.getLiteralText();
}

// Evaluate a small, bounded subset of declarations. Never load user code.
// Only follow named imports which are already part of the scan.
export function staticValue(node: Node | undefined, files: Map<SourceFile, string>, depth = 0): Node | undefined {
  if (!node || depth > 16) return;
  const follow = (child?: Node) => staticValue(child, files, depth + 1);
  if (Node.isAsExpression(node) || Node.isParenthesizedExpression(node) || Node.isSatisfiesExpression(node)) {
    return follow(node.getExpression());
  }
  if (Node.isPropertyAccessExpression(node)) return follow(field(follow(node.getExpression()), node.getName()));
  if (Node.isCallExpression(node) && node.getExpression().getText().endsWith(".router") && node.getArguments().length === 1) {
    const factory = node.getExpression().getText().split(".")[0];
    const init = node.getSourceFile().getVariableDeclaration(factory)?.getInitializer();
    if (init && Node.isCallExpression(init) && init.getExpression().getText() === "initContract") return follow(node.getArguments()[0]);
  }
  if (!Node.isIdentifier(node)) return node;
  const source = node.getSourceFile();
  const name = node.getText();
  const declaration = source.getVariableDeclaration(name);
  if (declaration) {
    if (declaration.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const) {
      return follow(declaration.getInitializer());
    }
    return;
  }
  for (const item of source.getImportDeclarations()) {
    const imported = item.getNamedImports().find(n => (n.getAliasNode()?.getText() ?? n.getName()) === name);
    if (!imported) continue;
    const target = item.getModuleSpecifierSourceFile();
    if (!target || !files.has(target)) return;
    const original = target.getVariableDeclaration(imported.getName());
    if (original?.getVariableStatement()?.isExported() &&
        original.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const) return follow(original.getInitializer());
    // Follow explicit re-exports of a constant only inside scanned source files.
    if (target.getExportDeclarations().some(d=>d.getNamedExports().some(n=>(n.getAliasNode()?.getText() ?? n.getName())===imported.getName()))) {
      const refs=target.getExportedDeclarations().get(imported.getName());
      const ref=refs?.length===1 ? refs[0] : undefined;
      if (Node.isVariableDeclaration(ref) && files.has(ref.getSourceFile()) &&
          ref.getVariableStatement()?.getDeclarationKind()===VariableDeclarationKind.Const) return follow(ref.getInitializer());
    }
  }
}

// Retain the symbolic path for a separate, explicitly selected contract package.
function importedContract(node: Node | undefined, path: string[] = [], depth = 0): { package: string; path: string[] } | undefined {
  if (!node || depth > 16) return;
  if (Node.isPropertyAccessExpression(node)) return importedContract(node.getExpression(), [node.getName(), ...path], depth + 1);
  if (!Node.isIdentifier(node)) return;
  const source = node.getSourceFile();
  const declaration = source.getVariableDeclaration(node.getText());
  if (declaration?.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const) {
    return importedContract(declaration.getInitializer(), path, depth + 1);
  }
  for (const item of source.getImportDeclarations()) {
    const name = item.getModuleSpecifierValue();
    if (name.startsWith(".")) continue;
    const imported = item.getNamedImports().find(n => (n.getAliasNode()?.getText() ?? n.getName()) === node.getText());
    if (imported) return { package: name, path: [imported.getName(), ...path] };
  }
}

export function contractOperation(root: SourceFile, files: Map<SourceFile, string>, path: string[]) {
  const declaration = root.getVariableDeclaration(path[0]);
  if (!declaration?.getVariableStatement()?.isExported()) return;
  let value = staticValue(declaration.getInitializer(), files);
  for (const key of path.slice(1)) value = staticValue(field(value, key), files);
  if (!value || !Node.isObjectLiteralExpression(value)) return;
  const verbsFound = strings(field(value, "method"), files);
  const addresses = strings(field(value, "path"), files);
  if (verbsFound.length !== 1 || addresses.length !== 1 || ![...verbs.values()].includes(verbsFound[0])) return;
  return { method: verbsFound[0], path: addresses[0],
    source: { file: files.get(value.getSourceFile())!, startLine: value.getStartLineNumber(), endLine: value.getEndLineNumber() } };
}

function field(node: Node | undefined, key: string) {
  if (!node || !Node.isObjectLiteralExpression(node)) return;
  const prop = node.getProperty(key);
  return prop && Node.isPropertyAssignment(prop) ? prop.getInitializer() : undefined;
}

export function strings(input: Node | undefined, files: Map<SourceFile, string>, depth = 0): string[] {
  if (depth > 1) return [];
  if(input && Node.isPropertyAccessExpression(input)){
    const literal=enumString(input,files);
    if(literal!==undefined)return [literal];
  }
  const value = staticValue(input, files);
  if (!value) return [];
  if(Node.isTemplateExpression(value)){
    let result=value.getHead().getLiteralText();
    for(const span of value.getTemplateSpans()){
      const expression=span.getExpression();
      const part=staticValue(expression,files);
      const literal=part && (Node.isStringLiteral(part) || Node.isNoSubstitutionTemplateLiteral(part))
        ? part.getLiteralText() : enumString(expression,files);
      if(literal===undefined)return [];
      result+=literal+span.getLiteral().getLiteralText();
    }
    return [result];
  }
  if (Node.isStringLiteral(value) || Node.isNoSubstitutionTemplateLiteral(value)) return [value.getLiteralText()];
  if (Node.isArrayLiteralExpression(value)) {
    const result = new Set<string>();
    for (const item of value.getElements()) {
      const values = strings(item, files, depth + 1);
      if (!values.length || result.size + values.length > 128) return [];
      for (const path of values) result.add(path);
    }
    return [...result];
  }
  return [];
}

export function httpOperations(method: MethodDeclaration, files: Map<SourceFile, string>, prefix: string) {
  const controller=decoratorUses(method.getFirstAncestorByKindOrThrow(SyntaxKind.ClassDeclaration),files).find(u=>u.name==="Controller");
  const arg=controller?.args[0];
  const options = staticValue(arg, files);
  const object = options && Node.isObjectLiteralExpression(options) ? options : undefined;
  const base = object ? field(object, "path") : arg;
  const paths = !base && (!arg || (object && !object.getProperty("path") && !object.getProperties().some(Node.isSpreadAssignment)))
    ? [""] : strings(base, files);
  const uses=decoratorUses(method,files);
  const versionArg = uses.find(d=>d.name==="Version")?.args[0] ?? field(object, "version");
  const hostArg = field(object, "host");
  const versions = strings(versionArg, files);
  const hosts = strings(hostArg, files);
  const unknownConstraint = !!((versionArg && !versions.length) || (hostArg && !hosts.length));
  return uses.flatMap(({name,decorator,args}) => {
    const isContract = name === "TsRestHandler";
    if (!isContract && !verbs.has(name)) return [];
    const entry=args[0];
    const contract = isContract ? staticValue(entry, files) : undefined;
    const declared = strings(field(contract, "method"), files);
    const verb = isContract ? (declared.length === 1 && [...verbs.values()].includes(declared[0]) ? declared[0] : undefined)
      : verbs.get(name);
    const suffix = isContract ? strings(field(contract, "path"), files) : entry ? strings(entry, files) : [""];
    const values = new Set<string>();
    if (verb && paths.length * suffix.length <= 512) {
      for (const root of paths) for (const leaf of suffix) {
        const path = ("/" + [prefix, root, leaf].join("/")).replace(/\/+/g, "/").replace(/\/$/, "") || "/";
        values.add(path);
      }
    }
    const contractSource = contract && Node.isObjectLiteralExpression(contract)
      ? { file: files.get(contract.getSourceFile()), startLine: contract.getStartLineNumber(), endLine: contract.getEndLineNumber() }
      : undefined;
    const resolved: (string | undefined)[] = values.size ? [...values] : [undefined];
    const reference = isContract && !contract ? importedContract(entry) : undefined;
    const contractRef = reference && paths.length === 1 ? { ...reference, prefix, base: paths[0] } : undefined;
    return resolved.map(path => ({ decorator, verb, path, versions, hosts, unknownConstraint, contractSource, contractRef, isContract }));
  });
}

export function graphqlOperations(method: MethodDeclaration, files: Map<SourceFile, string>) {
  return method.getDecorators().flatMap(decorator => {
    const operation = decorator.getName();
    if (!["Query", "Mutation", "Subscription"].includes(operation)) return [];
    const [first, second] = decorator.getArguments();
    const value = staticValue(first, files);
    const options = staticValue(second, files) ?? value;
    const explicit = field(options, "name") ?? (value && Node.isStringLiteral(value) ? value : undefined);
    const name = explicit ? strings(explicit, files)[0] : method.getName();
    return name && /^[_A-Za-z][_0-9A-Za-z]*$/.test(name) ? [{ operation, name, decorator }] : [];
  });
}

// ts-rest returns a framework handler. Its implementation is the body of
// this endpoint. Other callbacks inside it still have their own control flow.
export function tsRestBody(method:MethodDeclaration) {
  if (!method.getDecorators().length) return;
  const named=(node:Node|undefined,expected:string)=>{
    if(!Node.isIdentifier(node))return false;
    const declarations=node.getSymbol()?.getDeclarations();
    const spec=declarations?.length===1?declarations[0]:undefined;
    return Node.isImportSpecifier(spec) && spec.getName()===expected && !spec.isTypeOnly() &&
      !spec.getImportDeclaration().isTypeOnly() && spec.getImportDeclaration().getModuleSpecifierValue()==="@ts-rest/nest";
  };
  const decorators=method.getDecorators().filter(d=>named(d.getCallExpression()?.getExpression(),"TsRestHandler"));
  if(decorators.length!==1)return;
  const declared=decorators[0].getArguments()[0];
  const statements=method.getStatements();
  const last=statements.at(-1);
  if(!declared || !Node.isReturnStatement(last))return;
  const expr=last.getExpression();
  const call=Node.isAwaitExpression(expr)?expr.getExpression():expr;
  if(!Node.isCallExpression(call) || !named(call.getExpression(),"tsRestHandler") || call.getArguments().length!==2)return;
  const [actual,body]=call.getArguments();
  if(!Node.isArrowFunction(body) && !Node.isFunctionExpression(body))return;
  let left:Node=declared,right:Node=actual;
  while(Node.isPropertyAccessExpression(left) && Node.isPropertyAccessExpression(right)){
    if(left.getName()!==right.getName())return;
    left=left.getExpression();
    right=right.getExpression();
  }
  if(Node.isIdentifier(left) && Node.isIdentifier(right) && left.getSymbol() && left.getSymbol()===right.getSymbol())return body;
}
