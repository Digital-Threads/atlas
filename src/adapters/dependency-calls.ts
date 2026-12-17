import { Node, SyntaxKind, type CallExpression, type MethodDeclaration } from "ts-morph";

type Alias = { value: Node; key?: string; mutable: boolean };
type Reference = { field: string; method?: string; optional?: boolean; uncertain?: boolean };
type Resolution = { field: string; method: string; optional?: boolean } | { problem: "dynamic" | "receiver" };

// Keep this analysis local. Resolving symbols with a type checker for every
// call in a monorepo loads dependencies outside the selected scan inputs.
function declares(node: Node, name: string): boolean {
  if (Node.isIdentifier(node)) return node.getText()===name;
  return (Node.isObjectBindingPattern(node) || Node.isArrayBindingPattern(node)) &&
    node.getElements().some(e=>Node.isBindingElement(e) && declares(e.getNameNode(),name));
}

function binding(use: Node, method: MethodDeclaration): Alias | undefined {
  const name=use.getText();
  for (let scope=use.getParent(); scope && scope!==method; scope=scope.getParent()) {
    if (Node.isArrowFunction(scope) || Node.isFunctionExpression(scope) || Node.isFunctionDeclaration(scope)) {
      if (scope.getParameters().some(p=>declares(p.getNameNode(),name))) return;
    }
    if (Node.isCatchClause(scope)) {
      const variable=scope.getVariableDeclaration();
      if (variable && declares(variable.getNameNode(),name)) return;
    }
    if (Node.isForOfStatement(scope) || Node.isForInStatement(scope) || Node.isForStatement(scope)) {
      const init=scope.getInitializer();
      if (init && Node.isVariableDeclarationList(init) && init.getDeclarations().some(d=>declares(d.getNameNode(),name))) return;
    }
    if (!Node.isBlock(scope)) continue;
    for (const statement of scope.getStatements()) {
      if ((Node.isFunctionDeclaration(statement) || Node.isClassDeclaration(statement)) && statement.getName()===name) return;
      if (!Node.isVariableStatement(statement)) continue;
      for (const decl of statement.getDeclarations()) {
        const target=decl.getNameNode();
        if (!declares(target,name)) continue;
        const value=decl.getInitializer();
        if (!value || decl.getEnd()>use.getStart()) return;
        const mutable=statement.getDeclarationKind()!=="const";
        if (Node.isIdentifier(target)) return {value,mutable};
        if (!Node.isObjectBindingPattern(target)) return;
        const item=target.getElements().find(e=>e.getName()===name);
        if (!item || item.getDotDotDotToken() || item.getInitializer()) return;
        return {value,mutable,key:item.getPropertyNameNode()?.getText() ?? name};
      }
    }
  }
}

// Only exact references to injected fields qualify. A computed key or an
// unstable receiver records an evidence gap instead of a guessed graph edge.
export function dependencyCalls(method: MethodDeclaration, fields: Map<string,string>, calls: CallExpression[]) {
  const resolutions=new Map<CallExpression,Resolution>();
  const expanded=new Set<CallExpression>();
  if (!fields.size) return {resolutions,expanded};
  function ref(expr: Node, depth=0): Reference|undefined {
    if (depth>6) return;
    if (Node.isParenthesizedExpression(expr) || Node.isNonNullExpression(expr) || Node.isAsExpression(expr)) return ref(expr.getExpression(),depth+1);
    if (Node.isIdentifier(expr)) {
      const alias=binding(expr,method);
      if (!alias) return;
      const target=alias.key ? (alias.value.getKind()===SyntaxKind.ThisKeyword && fields.has(alias.key) ? {field:alias.key} : undefined)
        : ref(alias.value,depth+1);
      if (target) return {...target,uncertain:alias.mutable || target.uncertain};
      return;
    }
    if (!Node.isPropertyAccessExpression(expr) && !Node.isElementAccessExpression(expr)) return;
    const owner=expr.getExpression();
    const key=Node.isPropertyAccessExpression(expr) ? expr.getName() : expr.getArgumentExpression();
    const part=typeof key==="string" ? key : key && Node.isStringLiteral(key) ? key.getLiteralValue() : undefined;
    if (owner.getKind()===SyntaxKind.ThisKeyword) return part && fields.has(part) ? {field:part} : undefined;
    const target=ref(owner,depth+1);
    if (!target || target.method) return;
    return {...target,method:part,optional:expr.hasQuestionDotToken()};
  }
  function resolve(call: CallExpression, bound=false): Resolution|undefined {
    const expr=call.getExpression();
    if (Node.isPropertyAccessExpression(expr) && expr.getName()===(bound?"bind":"call")) {
      const member=ref(expr.getExpression());
      if (member?.method) {
        const arg=call.getArguments()[0];
        const context=arg && ref(arg);
        if (!context || context.uncertain || context.method || member.uncertain || context.field!==member.field) return {problem:"receiver"};
        return {field:member.field,method:member.method,optional:member.optional};
      }
    }
    if (bound || Node.isIdentifier(expr)) return;
    const target=ref(expr);
    if (!target) return;
    if (target.uncertain) return {problem:"receiver"};
    if (!target.method) return Node.isElementAccessExpression(expr) ? {problem:"dynamic"} : undefined;
    return {field:target.field,method:target.method,optional:target.optional || call.hasQuestionDotToken()};
  }
  for (const call of calls) {
    const expr=call.getExpression();
    if (!Node.isIdentifier(expr)) {
      // Fast path for direct property access without aliases or optional calls.
      if (!call.hasQuestionDotToken() && /^this\.[\w$]+\.[\w$]+$/.test(expr.getText())) continue;
      const result=resolve(call);
      if (result) resolutions.set(call,result);
      continue;
    }
    const alias=binding(expr,method);
    if (!alias) continue;
    if (alias.key) {
      if (ref(alias.value)) resolutions.set(call,{problem:"receiver"});
      continue;
    }
    const value=alias.value;
    let result:Resolution|undefined;
    if (Node.isCallExpression(value)) result=resolve(value,true);
    else if (ref(value)?.method) result={problem:"receiver"};
    if (Node.isArrowFunction(value) && !value.getParameters().length) {
      const body=value.getBody();
      if (Node.isCallExpression(body) && !body.getArguments().length) {
        result=resolve(body);
        if (result && !alias.mutable) expanded.add(body);
      }
    }
    if (result) resolutions.set(call,alias.mutable ? {problem:"receiver"} : result);
  }
  return {resolutions,expanded};
}
