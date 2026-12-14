import { Node, SyntaxKind, VariableDeclarationKind, type CallExpression, type MethodDeclaration, type SourceFile, type ClassDeclaration } from "ts-morph";

import { strings } from "./nest-operations.js";

type Binding = { client: string; service: string; unknownService?: boolean };
type Files = Map<SourceFile,string>;
const fields = new WeakMap<ClassDeclaration, Map<string,Binding>>();

function readService(call: CallExpression, tokens: Map<string,string>, files: Files): Binding | undefined {
  const property = call.getExpression().getText().match(/^this\.([\w$]+)\.getService$/);
  const [arg] = call.getArguments();
  if (!property || !arg) return;
  const client = tokens.get(property[1]) ?? property[1];
  const values = strings(arg, files);
  if (values.length === 1) return { client, service: values[0] };
  return { client, service: Node.isIdentifier(arg) ? arg.getText() : "?", unknownService: true };
}

// Keep the entire class in view. A later reassignment invalidates a unique receiver.
function fieldServices(owner: ClassDeclaration, tokens: Map<string,string>, files: Files) {
  const known = fields.get(owner);
  if (known) return known;
  const result = new Map<string, Binding>();
  fields.set(owner, result);
  if (!owner.getText().includes(".getService")) return result;
  const seen = new Set<string>();
  const assign = (name: string, node: Node) => {
    const binding = Node.isCallExpression(node) && readService(node,tokens,files);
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

export function grpcCalls(method: MethodDeclaration, tokens: Map<string, string>, files: Files) {
  const result = new Map<CallExpression, Binding & { rpc: string }>();
  const owner = method.getFirstAncestorByKindOrThrow(SyntaxKind.ClassDeclaration);
  const properties = fieldServices(owner,tokens,files);
  if (!properties.size && !method.getText().includes("getService")) return result;
  const bindings = new Map<Node, Binding>();
  for (const call of method.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expression = call.getExpression();
    if (!Node.isPropertyAccessExpression(expression)) continue;
    const receiver = expression.getExpression();
    const variable = call.getParent();
    if (expression.getName() === "getService" && Node.isVariableDeclaration(variable) &&
        variable.getVariableStatement()?.getDeclarationKind() === VariableDeclarationKind.Const) {
      const service = readService(call,tokens,files);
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

export function httpDestination(call: CallExpression, expression: string) {
  const [input, options] = call.getArguments();
  if (!input || !Node.isStringLiteral(input)) return;
  let url: URL;
  try { url = new URL(input.getLiteralText()); } catch { return; }
  if (!["http:", "https:"].includes(url.protocol)) return;
  let verb = expression.match(/\.(get|post|put|patch|delete|head|options)$/i)?.[1]?.toUpperCase();
  if (expression === "fetch") {
    if (options && (!Node.isObjectLiteralExpression(options) || options.getProperties().some(Node.isSpreadAssignment))) return;
    const prop = options?.getProperty("method");
    const initializer = prop && Node.isPropertyAssignment(prop) && prop.getInitializer();
    if (prop && (!initializer || !Node.isStringLiteral(initializer))) return;
    verb = initializer && Node.isStringLiteral(initializer) ? initializer.getLiteralText().toUpperCase() : "GET";
  }
  return verb ? { client: url.host, verb, path: url.pathname, protocol: "http" } : undefined;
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
