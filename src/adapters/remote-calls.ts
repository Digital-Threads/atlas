import { resolve } from "node:path";
import { ts, Node, SyntaxKind, VariableDeclarationKind, type CallExpression, type MethodDeclaration, type SourceFile, type ClassDeclaration } from "ts-morph";

import type { GrpcConstant } from "../core/types.js";
import { strings } from "./nest-operations.js";

type Binding = { client: string; service: string; unknownService?: boolean; importHint?:{module:string;name:string}; declaration?: GrpcConstant };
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
      const direct=names.get("package:"+item.getImportDeclaration().getModuleSpecifierValue());
      const declaration=(direct ?? (resolved && names.get(resolve(resolved.resolvedFileName))))?.find(c=>c.name===item.getName());
      if (declaration) {
        const {file,name,service,startLine}=declaration;
        return {service,declaration:{file,name,service,startLine}};
      }
    }
  }
  const values=strings(node,files);
  if (values.length===1) return {service:values[0]};
}
export function generatedHandlers(owner:ClassDeclaration,names:ServiceNames) {
  if (!names.size) return;
  const matches=owner.getDecorators().flatMap(d=>{
    const call=d.getCallExpression();
    if (!call || call.getArguments().length || !d.getName().endsWith("ControllerMethods")) return [];
    const item=call.getExpression().getSymbol()?.getDeclarations();
    if (item?.length!==1 || !Node.isImportSpecifier(item[0]) || item[0].isTypeOnly()) return [];
    const spec=item[0].getImportDeclaration();
    if (spec.isTypeOnly()) return [];
    const source=owner.getSourceFile();
    const file=ts.resolveModuleName(spec.getModuleSpecifierValue(),source.getFilePath(),
      source.getProject().getCompilerOptions(),ts.sys).resolvedModule;
    const controller=item[0].getName();
    const direct=names.get("package:"+spec.getModuleSpecifierValue());
    const hit=(direct ?? (file && names.get(resolve(file.resolvedFileName))))?.find(c=>c.controller?.name===controller);
    if (!hit?.controller) return [];
    const {service}=hit;
    return [{methods:new Set(hit.controller.methods),decorator:d,
      binding:{service,declaration:{service,file:hit.file,name:controller,startLine:hit.controller.line}}}];
  });
  return (method:string)=>{
    const selected=matches.filter(m=>m.methods.has(method));
    return selected.length===1 ? selected[0] : undefined;
  };
}
type Files = Map<SourceFile,string>;
const fields = new WeakMap<ClassDeclaration, Map<string,Binding>>();

// A generated module can be outside the scan. Use matching named imports
// in the same project as navigation hints only, never as registrations.
function namedImport(node:Node|undefined) {
  if(!Node.isIdentifier(node))return;
  const declarations=node.getSymbol()?.getDeclarations();
  const spec=declarations?.length===1?declarations[0]:undefined;
  if(!Node.isImportSpecifier(spec) || spec.isTypeOnly() || spec.getImportDeclaration().isTypeOnly())return;
  const path=spec.getImportDeclaration().getModuleSpecifierValue();
  if(!/^(?:@[\w.-]+\/)?[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/.test(path))return;
  return {module:path,name:spec.getName()};
}

function importHint(node:Node|undefined) {
  const ref=namedImport(node);
  return ref && /^[A-Z][A-Z0-9_]*_SERVICE_NAME$/.test(ref.name)?ref:undefined;
}

export function grpcMethodHint(decorator:Node|undefined,token:Node|undefined,rpc:string) {
  const ref=namedImport(decorator);
  if(ref?.module!=="@nestjs/microservices" || ref.name!=="GrpcMethod")return;
  const service=importHint(token);
  if(service && /^[A-Za-z_]\w*$/.test(rpc))return {...service,rpc:rpc.replace(/^./,c=>c.toLowerCase())};
}

export function controllerHints(owner:ClassDeclaration) {
  return owner.getDecorators().flatMap(d=>{
    const call=d.getCallExpression();
    if(!call || call.getArguments().length)return [];
    const ref=namedImport(call.getExpression());
    if(!ref || !/^[A-Z]\w*ServiceControllerMethods$/.test(ref.name))return [];
    const service=ref.name.slice(0,-"ControllerMethods".length);
    const name=service.replace(/([A-Z])([A-Z][a-z])/g,"$1_$2").replace(/([a-z0-9])([A-Z])/g,"$1_$2").toUpperCase()+"_NAME";
    return [{module:ref.module,name}];
  });
}

function readService(call: CallExpression, tokens: Map<string,string>, files: Files, names:ServiceNames): Binding | undefined {
  const property = call.getExpression().getText().match(/^this\.([\w$]+)\.getService$/);
  const [arg] = call.getArguments();
  if (!property || !arg) return;
  const client = tokens.get(property[1]) ?? property[1];
  const resolved=grpcService(arg,files,names);
  if (resolved) return {client,...resolved};
  return { client, service: Node.isIdentifier(arg) ? arg.getText() : "?", unknownService: true, importHint:importHint(arg) };
}

// Keep the entire class in view. A later reassignment invalidates a unique receiver.
function fieldServices(owner: ClassDeclaration, tokens: Map<string,string>, files: Files, names:ServiceNames) {
  const known = fields.get(owner);
  if (known) return known;
  const result = new Map<string, Binding>();
  fields.set(owner, result);
  // The client factory declares a remote interface. Only calls on an
  // unmodified constructor property of that exact class are candidates.
  for (const ctor of owner.getConstructors()) for (const param of ctor.getParameters()) {
    if (!param.isParameterProperty() || !param.isReadonly()) continue;
    const type=param.getTypeNode();
    if (!type || !Node.isTypeReference(type) || !/GrpcClient$/.test(type.getText())) continue;
    const symbol=type.getTypeName().getSymbol();
    const decl=(symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations();
    if (decl?.length!==1 || !Node.isClassDeclaration(decl[0]) || !files.has(decl[0].getSourceFile())) continue;
    if (decl[0].getMembers().length) continue;
    const base=decl[0].getExtends()?.getExpression();
    if (!base || !Node.isCallExpression(base) || base.getArguments().length!==1) continue;
    const refs=base.getExpression().getSymbol()?.getDeclarations();
    if (refs?.length!==1 || !Node.isImportSpecifier(refs[0]) || refs[0].getName()!=="CreateGrpcClient" ||
        !/(?:^|[/-])grpc$/.test(refs[0].getImportDeclaration().getModuleSpecifierValue())) continue;
    const arg=base.getArguments()[0];
    const service=grpcService(arg,files,names);
    const client=type.getText();
    if (!service && (!Node.isIdentifier(arg) || !arg.getText().endsWith("_SERVICE_NAME"))) continue;
    const value=service ?? {service:arg.getText(),unknownService:true,importHint:importHint(arg)};
    result.set(param.getName(),{client,...value});
  }
  if (!owner.getText().includes(".getService") && !result.size) return result;
  const seen = new Set<string>(result.keys());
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
export function responseReads(call:CallExpression, excludeMethods=false) {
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
    if (excludeMethods && Node.isCallExpression(parent) && parent.getExpression()===member) return;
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
