import { resolve } from "node:path";
import { ts, Node, SyntaxKind, VariableDeclarationKind, type CallExpression, type MethodDeclaration, type SourceFile, type ClassDeclaration } from "ts-morph";

import type { GrpcConstant } from "../core/types.js";
import { strings } from "./nest-operations.js";

type Binding = { client: string; service: string; unknownService?: boolean; declaration?: GrpcConstant };
export type ServiceNames = Map<string,GrpcConstant[]>;

export function grpcService(node:Node|undefined, files:Files, names:ServiceNames) {
  if (!node) return;
  if (names.size && Node.isIdentifier(node)) {
    const declarations=node.getSymbol()?.getDeclarations();
    const item=declarations?.length===1 && declarations[0];
    if (item && Node.isImportSpecifier(item) && !item.isTypeOnly() && !item.getImportDeclaration().isTypeOnly()) {
      // Resolve the actual named import with the project's paths. Do not add
      // ignored sources to the Project or feed their contents to other adapters.
      const source=node.getSourceFile();
      const resolved=ts.resolveModuleName(item.getImportDeclaration().getModuleSpecifierValue(),
        source.getFilePath(),source.getProject().getCompilerOptions(),ts.sys).resolvedModule;
      const declaration=resolved && names.get(resolve(resolved.resolvedFileName))?.find(c=>c.name===item.getName());
      if (declaration) return {service:declaration.service,declaration};
    }
  }
  const values=strings(node,files);
  if (values.length===1) return {service:values[0]};
}
type Files = Map<SourceFile,string>;
const fields = new WeakMap<ClassDeclaration, Map<string,Binding>>();

function readService(call: CallExpression, tokens: Map<string,string>, files: Files, names:ServiceNames): Binding | undefined {
  const property = call.getExpression().getText().match(/^this\.([\w$]+)\.getService$/);
  const [arg] = call.getArguments();
  if (!property || !arg) return;
  const client = tokens.get(property[1]) ?? property[1];
  const resolved=grpcService(arg,files,names);
  if (resolved) return {client,...resolved};
  return { client, service: Node.isIdentifier(arg) ? arg.getText() : "?", unknownService: true };
}

// Keep the entire class in view. A later reassignment invalidates a unique receiver.
function fieldServices(owner: ClassDeclaration, tokens: Map<string,string>, files: Files, names:ServiceNames) {
  const known = fields.get(owner);
  if (known) return known;
  const result = new Map<string, Binding>();
  fields.set(owner, result);
  if (!owner.getText().includes(".getService")) return result;
  const seen = new Set<string>();
  const assign = (name: string, node: Node) => {
    const binding = Node.isCallExpression(node) && readService(node,tokens,files,names);
    if (seen.has(name) || !binding) result.delete(name);
    else result.set(name,binding);
    seen.add(name);
  };
  for (const prop of owner.getProperties()) {
    const init = prop.getInitializer();
    if (init) assign(prop.getName(),init);
  }
  for (const expr of owner.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
    if (expr.getOperatorToken().getKind() !== SyntaxKind.EqualsToken ||
        expr.getFirstAncestorByKind(SyntaxKind.ClassDeclaration) !== owner) continue;
    const receiver = expr.getLeft().getText().match(/^this\.([\w$]+)$/);
    if (receiver) assign(receiver[1],expr.getRight());
  }
  return result;
}

export function grpcCalls(method: MethodDeclaration, tokens: Map<string, string>, files: Files, names:ServiceNames) {
  const result = new Map<CallExpression, Binding & { rpc: string }>();
  const owner = method.getFirstAncestorByKindOrThrow(SyntaxKind.ClassDeclaration);
  const properties = fieldServices(owner,tokens,files,names);
  if (!properties.size && !method.getText().includes("getService")) return result;
  const bindings = new Map<Node, Binding>();
  for (const call of method.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expression = call.getExpression();
    if (!Node.isPropertyAccessExpression(expression)) continue;
    const receiver = expression.getExpression();
    const variable = call.getParent();
    if (expression.getName() === "getService" && Node.isVariableDeclaration(variable) &&
        variable.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const) {
      const service = readService(call,tokens,files,names);
      if (service) bindings.set(variable, service);
      continue;
    }
    const field = receiver.getText().match(/^this\.([\w$]+)$/);
    const original = Node.isIdentifier(receiver) && bindings.size
      ? call.getFirstAncestorByKind(SyntaxKind.Block)?.getVariableDeclaration(receiver.getText()) : undefined;
    const binding = field ? properties.get(field[1]) : original && bindings.get(original);
    if (binding) result.set(call, { ...binding, rpc: expression.getName() });
  }
  return result;
}

export type ResponseRead = { field:string; line:number };

// Follow only a direct awaited response or an awaited RxJS conversion.
// The receiver must be the exact immutable binding, even inside nested scopes.
export function responseReads(call:CallExpression) {
  const reads:ResponseRead[]=[];
  let value:Node=call;
  const conversion=call.getParent();
  if (Node.isCallExpression(conversion)) {
    const fn=conversion.getExpression();
    if (conversion.getArguments()[0]!==call || !Node.isIdentifier(fn)) return reads;
    const declaration=fn.getSymbol()?.getDeclarations()[0];
    if (!declaration || !Node.isImportSpecifier(declaration) ||
        declaration.getImportDeclaration().getModuleSpecifierValue()!=="rxjs" ||
        !["firstValueFrom","lastValueFrom"].includes(declaration.getName())) return reads;
    value=conversion;
  }
  const awaited=value.getParent();
  if (!awaited || !Node.isAwaitExpression(awaited)) return reads;
  value=awaited;
  while (Node.isParenthesizedExpression(value.getParent())) value=value.getParentOrThrow();
  const capture=(expression:Node)=>{
    const member=expression.getParent();
    if (!member || !Node.isPropertyAccessExpression(member) || member.getExpression()!==expression) return;
    const parent=member.getParent();
    if (Node.isDeleteExpression(parent) || Node.isPostfixUnaryExpression(parent) || Node.isPrefixUnaryExpression(parent) ||
        (Node.isBinaryExpression(parent) && parent.getLeft()===member &&
         parent.getOperatorToken().getKind()>=SyntaxKind.FirstAssignment &&
         parent.getOperatorToken().getKind()<=SyntaxKind.LastAssignment)) return;
    reads.push({field:member.getName(),line:member.getNameNode().getStartLineNumber()});
  };
  capture(value);
  const variable=value.getParent();
  if (!variable || !Node.isVariableDeclaration(variable) ||
      variable.getVariableStatement()?.getDeclarationKind()!==VariableDeclarationKind.Const) return reads;
  const name=variable.getNameNode();
  if (Node.isObjectBindingPattern(name)) {
    for (const part of name.getElements()) {
      const field=part.getPropertyNameNode() ?? part.getNameNode();
      if (!part.getDotDotDotToken() && Node.isIdentifier(field)) reads.push({field:field.getText(),line:field.getStartLineNumber()});
    }
  } else if (Node.isIdentifier(name)) {
    const block=variable.getFirstAncestorByKind(SyntaxKind.Block);
    for (const ref of block?.getDescendantsOfKind(SyntaxKind.Identifier) ?? []) {
      if (ref.getStart()>value.getEnd() && ref.getText()===name.getText() &&
          ref.getSymbol()?.getDeclarations()[0]===variable) capture(ref);
    }
  }
  return reads;
}
