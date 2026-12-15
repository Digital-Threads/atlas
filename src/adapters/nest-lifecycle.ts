import {decoratorUses} from "./nest-decorators.js";
import { Node, SyntaxKind, type CallExpression, type MethodDeclaration, type SourceFile } from "ts-morph";
import type { HandlerFact } from "../core/types.js";
import { controlFlow } from "./control-flow.js";

type Kind=HandlerFact["kind"];
const hooks = new Map<string,Kind>([
  ["UseGuards","guard"],["UsePipes","pipe"],["UseInterceptors","interceptor"],["UseFilters","filter"],
]);
const globals = new Map<string,Kind>([
  ["useGlobalGuards","guard"],["useGlobalPipes","pipe"],["useGlobalInterceptors","interceptor"],["useGlobalFilters","filter"],
]);
export const globalTokens = new Map<string,Kind>([
  ["APP_GUARD","guard"],["APP_PIPE","pipe"],["APP_INTERCEPTOR","interceptor"],["APP_FILTER","filter"],
]);

// Report names, never constructor options, exception payloads or response literals.
function identifier(expr: Node | undefined): string | undefined {
  if (Node.isIdentifier(expr)) return expr.getText();
  if (Node.isPropertyAccessExpression(expr)) return expr.getName();
  if (Node.isNewExpression(expr)) return identifier(expr.getExpression());
  if (Node.isCallExpression(expr)) {
    const fn=expr.getExpression();
    if (Node.isPropertyAccessExpression(fn) && fn.getName()==="get") return identifier(expr.getArguments()[0]);
    const name=identifier(fn);
    if (name) return name+"()";
  }
}

function directCalls(scope:Node) {
  return scope.getDescendantsOfKind(SyntaxKind.CallExpression).filter(call=>
    call.getFirstAncestorByKind(SyntaxKind.Block)=== (Node.isBlock(scope) ? scope : undefined) &&
    !call.getAncestors().some(n=>n!==scope && n.getStart()>=scope.getStart() && n.getEnd()<=scope.getEnd() &&
      (Node.isArrowFunction(n) || Node.isFunctionExpression(n) || Node.isFunctionDeclaration(n) || Node.isMethodDeclaration(n))));
}

// Follow the actual NestFactory result in its bootstrap and explicit setup
// helpers accepting that instance. A second app in the same file stays isolated.
export function bootstrapHooks(create:CallExpression,files:Map<SourceFile,string>) {
  const result:HandlerFact[]=[];
  const variable=create.getFirstAncestorByKind(SyntaxKind.VariableDeclaration);
  if (!variable || !Node.isIdentifier(variable.getNameNode())) return result;
  const source=create.getSourceFile();
  const scope=create.getFirstAncestorByKind(SyntaxKind.Block) ?? source;
  function collect(call:CallExpression, instance:string) {
    const expr=call.getExpression();
    if (!Node.isPropertyAccessExpression(expr) || expr.getExpression().getText()!==instance) return;
    const kind=globals.get(expr.getName());
    const file=files.get(call.getSourceFile());
    if (!kind || !file) return;
    for (const arg of call.getArguments()) {
      result.push({kind,scope:"application",name:identifier(arg),file,line:arg.getStartLineNumber()});
    }
  }
  for (const call of directCalls(scope)) {
    if (call.getStart()<=create.getStart()) continue;
    collect(call,variable.getName());
    const callee=call.getExpression();
    if (!Node.isIdentifier(callee)) continue;
    const at=call.getArguments().findIndex(arg=>Node.isIdentifier(arg) && arg.getText()===variable.getName());
    if (at<0) continue;
    const helper=callee.getDefinitionNodes().filter(Node.isFunctionDeclaration).filter(fn=>files.has(fn.getSourceFile()));
    if (helper.length!==1) continue;
    const param=helper[0].getParameters()[at]?.getNameNode();
    const body=helper[0].getBody();
    if (body && Node.isIdentifier(param)) for (const nested of directCalls(body)) collect(nested,param.getText());
  }
  return result;
}

function exitName(value:Node|undefined):string|undefined {
  if (Node.isAwaitExpression(value) || Node.isAsExpression(value) || Node.isParenthesizedExpression(value)) return exitName(value.getExpression());
  if (Node.isObjectLiteralExpression(value)) {
    const keys=value.getProperties().map(p=>{
      if ((Node.isPropertyAssignment(p) || Node.isShorthandPropertyAssignment(p)) && Node.isIdentifier(p.getNameNode())) return p.getName();
      return "…";
    });
    return "{ "+keys.join(", ")+" }";
  }
  return identifier(value);
}

export function handlerLifecycle(method:MethodDeclaration,file:string,application:HandlerFact[],files:Map<SourceFile,string>) {
  const result:HandlerFact[]=[...application];
  const controller=method.getFirstAncestorByKindOrThrow(SyntaxKind.ClassDeclaration);
  for (const owner of [controller,method]) {
    const scope=owner===method ? "handler" : "controller";
    for (const {name,args,definition} of decoratorUses(owner,files)) {
      const kind=hooks.get(name);
      if (kind) for (const arg of args) {
        result.push({kind,scope,name:identifier(arg),file:files.get(arg.getSourceFile()) ?? file,line:arg.getStartLineNumber()});
      }
      if (owner===method && name==="HttpCode") {
        const status=args[0];
        result.push({kind:"status",scope,file:files.get(definition.getSourceFile()) ?? file,line:definition.getStartLineNumber(),
          name:Node.isNumericLiteral(status) ? status.getText() : identifier(status)});
      }
    }
  }
  const responses=new Set<string>();
  for (const param of method.getParameters()) for (const {name:dec,args,decorator} of decoratorUses(param,files)) {
    if (["Res","Response"].includes(dec)) {
      if(Node.isIdentifier(param.getNameNode())) responses.add(param.getName());
      result.push({kind:"response",scope:"parameter",file,line:decorator.getStartLineNumber()});
    }
    if (!["Param","Query","Body","UploadedFile","UploadedFiles"].includes(dec)) continue;
    for (const arg of args) {
      const name=identifier(arg);
      if (name?.endsWith("Pipe") || Node.isNewExpression(arg)) {
        result.push({kind:"pipe",scope:"parameter",name,file,line:arg.getStartLineNumber()});
      }
    }
  }
  const body=method.getBody();
  // Record only response API names and numeric HTTP status codes. Response
  // bodies, headers and URL arguments never belong in the summary.
  if(body && responses.size) {
    for(const v of body.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) responses.delete(v.getName());
    body.forEachDescendant((node,walk)=>{
      if (Node.isArrowFunction(node) || Node.isFunctionExpression(node) || Node.isFunctionDeclaration(node) ||
          Node.isMethodDeclaration(node) || Node.isClassDeclaration(node)) {walk.skip();return;}
      if(!Node.isCallExpression(node)) return;
      const prop=node.getExpression();
      if(!Node.isPropertyAccessExpression(prop) || !["status","code","send","json","end","redirect","sendStatus"].includes(prop.getName())) return;
      let receiver=prop.getExpression();
      while(Node.isCallExpression(receiver)) {
        const op=receiver.getExpression();
        if(!Node.isPropertyAccessExpression(op) || !["status","code","type","header"].includes(op.getName())) return;
        receiver=op.getExpression();
      }
      if(!Node.isIdentifier(receiver) || !responses.has(receiver.getText())) return;
      const {stopped,guards}=controlFlow(node,method);
      if(stopped) return;
      const arg=node.getArguments()[0];
      const status=["code","status","sendStatus"].includes(prop.getName());
      const number=status && Node.isNumericLiteral(arg) && /^[1-5][0-9]{2}$/.test(arg.getText()) ? arg.getText() : "";
      result.push({kind:status ? "status" : "response",scope:"handler",file,line:node.getStartLineNumber(),
        name:receiver.getText()+"."+prop.getName()+"("+number+")",
        conditional:guards.length>0 || !!node.getFirstAncestorByKind(SyntaxKind.CatchClause) || undefined});
    });
  }
  body?.forEachDescendant((node,walk)=>{
    if (Node.isArrowFunction(node) || Node.isFunctionExpression(node) || Node.isFunctionDeclaration(node) ||
        Node.isMethodDeclaration(node) || Node.isClassDeclaration(node) || Node.isGetAccessorDeclaration(node) ||
        Node.isSetAccessorDeclaration(node)) { walk.skip(); return; }
    if (!Node.isReturnStatement(node) && !Node.isThrowStatement(node)) return;
    const {stopped,guards}=controlFlow(node,method);
    if (stopped) return;
    result.push({kind:Node.isReturnStatement(node) ? "return" : "throw",scope:"handler",
      name:exitName(node.getExpression()),file,line:node.getStartLineNumber(),
      conditional:guards.length>0 || !!node.getFirstAncestorByKind(SyntaxKind.CatchClause) ||
        !!node.getFirstAncestorByKind(SyntaxKind.SwitchStatement) || undefined});
    walk.skip();
  });
  return result;
}
