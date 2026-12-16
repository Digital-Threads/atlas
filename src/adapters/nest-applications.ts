import { staticValue } from "./nest-operations.js";
import { Node, SyntaxKind, type CallExpression, type SourceFile } from "ts-morph";
import type { GraphEdge } from "../core/types.js";

export interface NestApplication {
  id: string;
  name: string;
  bindingName?: string;
  file: string;
  line: number;
  root: string;
  prefix: string;
  prefixUnknown?: boolean;
  grpcPackages?: string[];
}

export function isTestSource(file: string): boolean {
  return /(?:^|\/)(?:__tests__|tests?|e2e)\//i.test(file) ||
    /\.(?:spec|test|e2e-spec|e2e-test)\.[jt]s$/i.test(file);
}

// A shared controller may belong to both HTTP and RPC bootstraps. Keep
// explicit Nest gRPC registrations separate from the general module scopes.
function listenerPackages(calls:CallExpression[],create:CallExpression) {
  const declaration=create.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
  if (!declaration || declaration.getVariableStatement()?.getDeclarationKind()!=="const") return;
  const packages=new Set<string>();
  for (const call of calls) {
    const member=call.getExpression();
    if (!Node.isPropertyAccessExpression(member) || member.getName()!=="connectMicroservice" ||
        member.getExpression().getSymbol()?.getDeclarations()[0]!==declaration) continue;
    const options=call.getArguments()[0];
    if (!Node.isObjectLiteralExpression(options) || options.getProperties().some(p=>!Node.isPropertyAssignment(p))) continue;
    const transport=options.getProperty("transport")?.asKind(SyntaxKind.PropertyAssignment)?.getInitializer();
    if (!Node.isPropertyAccessExpression(transport) || transport.getName()!=="GRPC") continue;
    const imported=transport.getExpression().getSymbol()?.getDeclarations()[0];
    if (!Node.isImportSpecifier(imported) || imported.getName()!=="Transport" ||
        imported.getImportDeclaration().getModuleSpecifierValue()!=="@nestjs/microservices") continue;
    const nested=options.getProperty("options")?.asKind(SyntaxKind.PropertyAssignment)?.getInitializer();
    if (!Node.isObjectLiteralExpression(nested) || nested.getProperties().some(p=>!Node.isPropertyAssignment(p))) continue;
    const value=nested.getProperty("package")?.asKind(SyntaxKind.PropertyAssignment)?.getInitializer();
    for (const item of Node.isArrayLiteralExpression(value) ? value.getElements() : [value]) {
      if (Node.isStringLiteral(item) && /^[\w.]+$/.test(item.getLiteralText())) packages.add(item.getLiteralText());
    }
  }
  if (packages.size) return [...packages];
}

// Follow one explicit bootstrap helper with the same application argument.
// Nested callbacks, shadowed names, options with exclusions and dynamic values
// cannot establish a single prefix for every controller.
function bootstrapPrefix(create:CallExpression,calls:CallExpression[],files:Map<SourceFile,string>) {
  const declaration=create.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
  if(!declaration)return {};
  const scope=create.getFirstAncestorByKind(SyntaxKind.Block);
  const values:(string|undefined)[]=[];
  function prefix(call:CallExpression,owner:Node,block:Node|undefined) {
    const member=call.getExpression();
    if(!Node.isPropertyAccessExpression(member) || member.getName()!=="setGlobalPrefix" ||
      member.getExpression().getSymbol()?.getDeclarations()[0]!==owner)return;
    const arg=call.getArguments()[0];
    const value=Node.isIdentifier(arg) && arg.getSymbol()?.getDeclarations().some(d=>Node.isParameterDeclaration(d) ||
      (Node.isVariableDeclaration(d) && !!d.getFirstAncestorByKind(SyntaxKind.Block))) ? undefined : staticValue(arg,files);
    const stmt=call.getParent();
    values.push(call.getArguments().length===1 && Node.isExpressionStatement(stmt) &&
      (block ? stmt.getParent()===block : Node.isSourceFile(stmt.getParent())) &&
      (Node.isStringLiteral(value)||Node.isNoSubstitutionTemplateLiteral(value)) ? value.getLiteralText() : undefined);
  }
  for(const other of calls) {
    if(other.getStart()<=create.getStart())continue;
    prefix(other,declaration,scope);
    const callee=other.getExpression();
    if(!Node.isIdentifier(callee))continue;
    const args=other.getArguments();
    const at=args.findIndex(a=>Node.isIdentifier(a) && a.getSymbol()?.getDeclarations()[0]===declaration);
    if(at<0)continue;
    const symbol=callee.getSymbol();
    const defs=(symbol?.getAliasedSymbol()??symbol)?.getDeclarations();
    const helper=defs?.length===1 ? defs[0] : undefined;
    if(!Node.isFunctionDeclaration(helper) || !files.has(helper.getSourceFile()))continue;
    const param=helper.getParameters()[at],body=helper.getBody();
    if(!param || !body || !Node.isIdentifier(param.getNameNode()))continue;
    const before=values.length;
    for(const nested of body.getDescendantsOfKind(SyntaxKind.CallExpression))prefix(nested,param,body);
    const stmt=other.getParent();
    if(values.length>before && (!Node.isExpressionStatement(stmt) ||
      (scope ? stmt.getParent()!==scope : !Node.isSourceFile(stmt.getParent()))))values.push(undefined);
  }
  return !values.length ? {} : values.length===1 && values[0]!==undefined ? {prefix:values[0]} : {prefixUnknown:true};
}

export function discoverApplications(
  sources: Map<string, SourceFile>,
  resolveModule: (name: string, file: string) => string | undefined,
  onCreate?: (id:string,call:CallExpression)=>void,
): NestApplication[] {
  const result: NestApplication[] = [];
  const files=new Map([...sources].map(([file,source])=>[source,file]));
  for (const [file, source] of sources) {
    if (isTestSource(file) || !source.getFullText().includes("NestFactory")) continue;
    const calls = source.getDescendantsOfKind(SyntaxKind.CallExpression);
    for (const call of calls) {
      if (call.getExpression().getText() !== "NestFactory.create") continue;
      const entry = call.getArguments()[0];
      if (!entry) continue;
      const moduleName = entry.getText().match(/^[\w$]+/)?.[0];
      if (!moduleName) continue;
      const root = resolveModule(moduleName, file);
      if (!root) continue;
      const variable = call.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
      const instance = variable?.getName();
      const prefix=bootstrapPrefix(call,calls,files);
      const name = file.match(/^src\/apps\/([\w.-]+)\.[jt]s$/)?.[1] ??
        file.match(/(?:^|\/)(?:apps|services|packages)\/([^/]+)\//)?.[1] ??
        file.replace(/(?:^|\/)(?:src\/)?main\.[jt]s$/, "").split("/").at(-1);
      const owner = call.getFirstAncestorByKind(SyntaxKind.FunctionDeclaration)?.getName();
      const key = [file, owner, instance, moduleName].filter(Boolean).join("#");
      const id = result.some(app => app.id === key) ? key + "#" + call.getStart() : key;
      onCreate?.(id,call);
      result.push({ id, grpcPackages:listenerPackages(calls,call), name: name || moduleName, root, file, line: call.getStartLineNumber(),
        prefix:"", ...prefix });
    }
  }
  const counts = new Map<string, number>();
  for (const app of result) counts.set(app.name, (counts.get(app.name) ?? 0) + 1);
  // Workspace selectors use the entry point, even when display names
  // include module names and source lines. Never guess between bootstraps.
  const entry=(file:string)=>file.match(/^(?:apps|services)\/([^/]+)\/src\/main\.[jt]s$/)?.[1] ??
    (/^src\/main\.[jt]s$/.test(file) ? "main" : undefined);
  return result.map(app=>{
    const name=counts.get(app.name)! > 1
      ? app.name + " · " + app.root.slice("module:".length).split("@")[0] + " L" + app.line : app.name;
    const key=entry(app.file);
    const unique=key && !result.some(other=>other!==app && (entry(other.file)===key || other.name===key && counts.get(key)===1));
    return {...app,name,...(unique && key!==name ? {bindingName:key} : {})};
  });
}

// Index declared module relationships before visiting methods. A controller
// imported from a shared module can belong to several application roots.
export function moduleScopes(apps: NestApplication[], edges: Omit<GraphEdge, "id">[], roots=new Map<string,string[]>(),
  implementations: [string,string][] = []) {
  const members = new Map<string, Set<string>>();
  const owners = new Map<string, Set<string>>();
  const imports = new Map<string, Set<string>>();
  const exports = new Map<string, Set<string>>();
  function add(map: Map<string, Set<string>>, from: string, to: string) {
    const set = map.get(from) ?? new Set<string>();
    set.add(to);
    map.set(from, set);
  }
  for (const edge of edges) {
    if (!edge.from.startsWith("module:")) continue;
    if (edge.type === "exports") add(exports, edge.from, edge.to);
    if (edge.type === "imports") add(imports, edge.from, edge.to);
    else if (edge.type !== "contains" && edge.type !== "provides") continue;
    add(members, edge.from, edge.to);
    add(owners, edge.to, edge.from);
  }

  // Nest constructs a useClass implementation inside the declaring module.
  // Keep the graph's token → implementation edge separate from ownership.
  for (const [moduleId, implementation] of implementations) {
    add(members, moduleId, implementation);
    add(owners, implementation, moduleId);
  }
  const applications = new Map<string, NestApplication[]>();
  for (const app of apps) {
    const pending = [app.root,...roots.get(app.id)??[]];
    const seen = new Set<string>();
    while (pending.length) {
      const current = pending.pop()!;
      if (seen.has(current)) continue;
      seen.add(current);
      const previous = applications.get(current) ?? [];
      previous.push(app);
      applications.set(current, previous);
      if (current.startsWith("module:")) pending.push(...(members.get(current) ?? []));
    }
  }
  return { applications, owners, imports, exports, multiple: apps.length > 1 };
}
