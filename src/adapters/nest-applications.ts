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
}

export function isTestSource(file: string): boolean {
  return /(?:^|\/)(?:__tests__|tests?|e2e)\//i.test(file) ||
    /\.(?:spec|test|e2e-spec|e2e-test)\.[jt]s$/i.test(file);
}

export function discoverApplications(
  sources: Map<string, SourceFile>,
  resolveModule: (name: string, file: string) => string | undefined,
  onCreate?: (id:string,call:CallExpression)=>void,
): NestApplication[] {
  const result: NestApplication[] = [];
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
      const scope = call.getFirstAncestorByKind(SyntaxKind.Block);
      const instance = variable?.getName();
      const prefixCalls = instance ? calls.filter(other =>
        other.getExpression().getText() === instance + ".setGlobalPrefix" &&
        other.getFirstAncestorByKind(SyntaxKind.Block) === scope && other.getStart() > call.getStart()) : [];
      const arg = prefixCalls[0]?.getArguments()[0];
      const literal = arg && (Node.isStringLiteral(arg) || Node.isNoSubstitutionTemplateLiteral(arg));
      const prefixUnknown = prefixCalls.length > 1 || (prefixCalls.length === 1 && !literal);
      const name = file.match(/(?:^|\/)(?:apps|services|packages)\/([^/]+)\//)?.[1] ??
        file.replace(/(?:^|\/)(?:src\/)?main\.[jt]s$/, "").split("/").at(-1);
      const owner = call.getFirstAncestorByKind(SyntaxKind.FunctionDeclaration)?.getName();
      const key = [file, owner, instance, moduleName].filter(Boolean).join("#");
      const id = result.some(app => app.id === key) ? key + "#" + call.getStart() : key;
      onCreate?.(id,call);
      result.push({ id, name: name || moduleName, root, file, line: call.getStartLineNumber(),
        prefix: literal && !prefixUnknown ? arg.getLiteralText() : "", ...(prefixUnknown ? { prefixUnknown } : {}) });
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
export function moduleScopes(apps: NestApplication[], edges: Omit<GraphEdge, "id">[]) {
  const members = new Map<string, Set<string>>();
  const owners = new Map<string, Set<string>>();
  const imports = new Map<string, Set<string>>();
  function add(map: Map<string, Set<string>>, from: string, to: string) {
    const set = map.get(from) ?? new Set<string>();
    set.add(to);
    map.set(from, set);
  }
  for (const edge of edges) {
    if (!edge.from.startsWith("module:")) continue;
    if (edge.type === "imports") add(imports, edge.from, edge.to);
    else if (edge.type !== "contains" && edge.type !== "provides") continue;
    add(members, edge.from, edge.to);
    add(owners, edge.to, edge.from);
  }

  const applications = new Map<string, NestApplication[]>();
  for (const app of apps) {
    const pending = [app.root];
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
  return { applications, owners, imports, multiple: apps.length > 1 };
}
