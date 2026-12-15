import { Node, SyntaxKind, type MethodDeclaration, type CallExpression } from "ts-morph";
import type { TransactionScope, TransactionExit } from "../core/transactions.js";
import { controlFlow } from "./control-flow.js";

const wrappers=new Set(["transaction","$transaction","startTransaction","withTransaction","runInTransaction"]);
const ends=new Map<string,"commit"|"rollback">([["commit","commit"],["commitTransaction","commit"],["rollback","rollback"],["rollbackTransaction","rollback"]] as const);

function localCall(call:CallExpression,method:MethodDeclaration) {
  for(let p=call.getParent();p && p!==method;p=p.getParent()) {
    if(Node.isArrowFunction(p)||Node.isFunctionExpression(p)||Node.isFunctionDeclaration(p)||Node.isMethodDeclaration(p)) return false;
  }
  return !controlFlow(call,method).stopped;
}

// Evidence is lexical. Never claim that a driver executed a callback or that
// a particular ORM expression actually used the transaction.
export function transactionScopes(method:MethodDeclaration):TransactionScope[]|undefined {
  const body=method.getBody();
  if (!body || !/transaction|commit|rollback/i.test(body.getText())) return;
  const calls=body.getDescendantsOfKind(SyntaxKind.CallExpression);
  const scopes:TransactionScope[]=[];
  const direct=calls.filter(c=>localCall(c,method));
  const exits=(receiver:string,after:number):TransactionExit[]=>{
    const result:TransactionExit[]=[];
    for(const call of direct) {
      if(call.getStart()<=after) continue;
      const expr=call.getExpression();
      if(!Node.isPropertyAccessExpression(expr) || expr.getExpression().getText()!==receiver) continue;
      const kind=ends.get(expr.getName());
      if(kind) result.push({kind,line:call.getStartLineNumber(),caught:!!call.getFirstAncestorByKind(SyntaxKind.CatchClause)});
    }
    return result;
  };
  for (const call of calls) {
    const expr=call.getExpression();
    if(!Node.isPropertyAccessExpression(expr) || !wrappers.has(expr.getName()) || controlFlow(call,method).stopped) continue;
    const args=call.getArguments();
    const callback=args.find(arg=>Node.isArrowFunction(arg)||Node.isFunctionExpression(arg));
    const base={name:expr.getName(),line:call.getStartLineNumber(),offset:call.getStart()};
    if(callback && (Node.isArrowFunction(callback)||Node.isFunctionExpression(callback))) {
      const parameter=callback.getParameters()[0]?.getNameNode();
      const nested:TransactionExit[]=[];
      callback.getBody().forEachDescendant((node,walk)=>{
        if(Node.isArrowFunction(node)||Node.isFunctionExpression(node)||Node.isFunctionDeclaration(node)||Node.isClassDeclaration(node)) {
          walk.skip();return;
        }
        if((Node.isReturnStatement(node)||Node.isThrowStatement(node)) && !controlFlow(node,callback).stopped) {
          nested.push({kind:Node.isThrowStatement(node)?"throw":"return",line:node.getStartLineNumber()});
        }
      });
      scopes.push({...base,kind:"callback",parameter:Node.isIdentifier(parameter)?parameter.getText():undefined,
        arg:args.indexOf(callback),from:callback.getStart(),to:callback.getEnd(),exits:nested});
      continue;
    }
    if(!direct.includes(call)) continue;
    const init=Node.isAwaitExpression(call.getParent()) ? call.getParent()! : call;
    const variable=init.getParent();
    const receiver=Node.isVariableDeclaration(variable) && variable.getInitializer()===init &&
      Node.isIdentifier(variable.getNameNode()) ? variable.getName() :
      base.name==="startTransaction" && Node.isIdentifier(expr.getExpression()) ? expr.getExpression().getText() : undefined;
    if (!receiver) continue;
    const terminal=exits(receiver,call.getEnd());
    if (!terminal.length) continue;
    const declarations=body.getDescendantsOfKind(SyntaxKind.VariableDeclaration);
    const unique=(name:string)=>declarations.filter(v=>v.getName()===name).length<=1;
    if (!unique(receiver)) continue;
    const aliases=new Set([receiver]);
    for(const v of declarations) {
      const init=v.getInitializer();
      let ref=init;
      while(Node.isAsExpression(ref) || Node.isParenthesizedExpression(ref) || Node.isNonNullExpression(ref)) ref=ref.getExpression();
      if(v.getStart()>call.getEnd() && v.getVariableStatement()?.getDeclarationKind()==="const" &&
          unique(v.getName()) && Node.isIdentifier(ref) && ref.getText()===receiver) aliases.add(v.getName());
    }
    const cb=direct.flatMap(c=>{
      const callee=c.getExpression();
      if(!Node.isIdentifier(callee)||c.getStart()<call.getEnd()||c.getStartLineNumber()>terminal[0].line) return [];
      const param=method.getParameters().findIndex(p=>p.getName()===callee.getText());
      const arg=c.getArguments()[0];
      return param>=0 && !declarations.some(v=>v.getName()===callee.getText()) && Node.isIdentifier(arg) && aliases.has(arg.getText()) ? [param] : [];
    });
    scopes.push({...base,kind:"explicit",parameter:receiver,from:call.getEnd(),to:method.getEnd(),
      arg:cb.length===1 ? cb[0] : undefined,exits:terminal});
  }
  return scopes.length ? scopes : undefined;
}
