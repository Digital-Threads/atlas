import { ts, type Node } from "ts-morph";
import type { CodeRule } from "../core/types.js";

// Store coordinates, not another copy of source. The UI can only display
// excerpts already available in the redacted preview of this callable.
export function codeRules(node:Node) {
  const root=node.compilerNode, source=root.getSourceFile();
  const rules:CodeRule[]=[];
  const seen=new Set<string>();
  const row=(pos:number)=>source.getLineAndCharacterOfPosition(pos).line+1;
  function location(n:ts.Node):[number,number] {return [row(n.getStart(source)),row(n.getEnd())];}
  function arm(n:ts.Node) {
    const first=ts.isBlock(n)?n.statements[0]:n;
    if(first)return location(first);
  }
  function mark(kind:CodeRule["kind"],n:ts.Node) {
    const line=location(n);
    const key=kind+line[0];
    if(!seen.has(key))rules.push({kind,line});
    seen.add(key);
  }
  function visit(n:ts.Node) {
    if(ts.isTypeNode(n))return;
    if(ts.isIfStatement(n) || ts.isConditionalExpression(n)) {
      const positive=ts.isIfStatement(n)?n.thenStatement:n.whenTrue;
      const negative=ts.isIfStatement(n)?n.elseStatement:n.whenFalse;
      const line=location(ts.isIfStatement(n)?n.expression:n.condition);
      const guardLine=row(n.getStart(source));
      rules.push({kind:"branch",line,...(line[0]!==guardLine?{guardLine}:{}),yes:arm(positive),no:negative&&arm(negative)});
    }
    if(ts.isIdentifier(n)) {
      const token=n.text;
      if(/role|permission|access|guard|authoriz|isAdmin|isOwner|privilege/i.test(token))mark("access",n);
      if(/status|state|enabled|disabled|unread|confirmed|rolled_?back/i.test(token))mark("state",n);
    }
    if(ts.isCaseClause(n))mark("state",n.expression);
    ts.forEachChild(n,visit);
  }
  visit(root);
  return rules.length?rules:undefined;
}
