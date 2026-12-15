import { Node, SyntaxKind, type MethodDeclaration } from "ts-morph";
import type { HandlerFact } from "../core/types.js";

type Destination = {path:string;verb:string};
export type Registration = {fact:HandlerFact; routes:Destination[]};

// Only attach middleware to a route when the path and HTTP verb are literal.
// Wildcards, exclusions and runtime configuration still have a source location.
function destination(arg:Node):Destination|undefined {
  let path=arg, verb="ALL";
  if (Node.isObjectLiteralExpression(arg)) {
    const name=arg.getProperty("path"), method=arg.getProperty("method");
    if (arg.getProperties().length!==2 || !Node.isPropertyAssignment(name) || !Node.isPropertyAssignment(method)) return;
    const value=name.getInitializer(), member=method.getInitializer();
    if (!value || !Node.isPropertyAccessExpression(member) || member.getExpression().getText()!=="RequestMethod") return;
    path=value;
    verb=member.getName();
  }
  if (!Node.isStringLiteral(path) && !Node.isNoSubstitutionTemplateLiteral(path)) return;
  const text=path.getLiteralText();
  if (!/^[\w./-]+$/.test(text)) return;
  return {path:("/"+text).replace(/\/+/g,"/").replace(/\/$/,"") || "/",verb};
}

export function middlewareRegistrations(method:MethodDeclaration, file:string, sourceMethod:string,
  onClass:(name:string)=>void, onUnknown:(node:Node)=>void) {
  const registrations:Registration[]=[];
  const receiver=method.getParameters()[0]?.getName();
  if (!receiver) return registrations;
  for (const call of method.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const expr=call.getExpression();
    if (!Node.isPropertyAccessExpression(expr) || expr.getName()!=="apply" ||
        expr.getExpression().getText()!==receiver) continue;
    const next=call.getParent();
    const invocation=next?.getParent();
    const targets=Node.isPropertyAccessExpression(next) && next.getName()==="forRoutes" &&
      Node.isCallExpression(invocation) && Node.isExpressionStatement(invocation.getParent()) &&
      invocation.getParent()?.getParent()===method.getBody() ? invocation.getArguments() : [];
    const routes:Destination[]=[];
    if (!targets.length) onUnknown(call);
    for (const target of targets) {
      const rule=destination(target);
      if (rule) routes.push(rule);
      else onUnknown(target);
    }
    for (const arg of call.getArguments()) {
      const direct=Node.isIdentifier(arg);
      if (direct) onClass(arg.getText());
      else if (!Node.isFunctionExpression(arg) && !Node.isArrowFunction(arg)) { onUnknown(arg); continue; }
      registrations.push({routes,fact:{kind:"middleware",scope:"module",sourceMethod,
        name:direct ? arg.getText() : method.getFirstAncestorByKind(SyntaxKind.ClassDeclaration)?.getName()+".configure()",
        file,line:arg.getStartLineNumber()}});
    }
  }
  return registrations;
}
