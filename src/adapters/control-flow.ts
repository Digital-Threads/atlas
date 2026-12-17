import { Node, SyntaxKind, type Statement } from "ts-morph";
import type { StepGuard } from "../core/request-flow.js";

function literal(node:Node):boolean|undefined {
  if (Node.isParenthesizedExpression(node)) return literal(node.getExpression());
  if (node.getKind()===SyntaxKind.TrueKeyword) return true;
  if (node.getKind()===SyntaxKind.FalseKeyword) return false;
}

function exits(node: Node | undefined): boolean {
  if (!node) return false;
  if (Node.isReturnStatement(node) || Node.isThrowStatement(node)) return true;
  if (Node.isBlock(node)) return node.getStatements().some(exits);
  if (!Node.isIfStatement(node)) return false;
  const truth=literal(node.getExpression());
  return (truth===false || exits(node.getThenStatement())) && (truth===true || exits(node.getElseStatement()));
}

interface Prefix { stopped: boolean; guards: StepGuard[] }
const prefixes = new WeakMap<Node,Prefix>();

// Only compare siblings of the current statement. An exit in the opposite arm,
// nested function or another loop must not remove unrelated calls.
function analyzeBlock(statements: Statement[]) {
  let prefix: Prefix = { stopped:false, guards:[] };
  for (const statement of statements) {
    prefixes.set(statement,prefix);
    if (prefix.stopped) continue;
    if (exits(statement)) { prefix = { ...prefix, stopped:true }; continue; }
    const line = statement.getStartLineNumber();
    if (Node.isIfStatement(statement) && literal(statement.getExpression())===undefined && (exits(statement.getThenStatement()) || exits(statement.getElseStatement()))) {
      prefix = { ...prefix, guards:[...prefix.guards,{kind:"continue",line}] };
    }
    if (Node.isExpressionStatement(statement)) {
      const expression = statement.getExpression();
      if (!Node.isAwaitExpression(expression)) continue;
      const call = expression.getExpression();
      if (Node.isCallExpression(call) && call.getExpression().getText()==="Promise.all") {
        prefix = { ...prefix, guards:[...prefix.guards,{kind:"join",line}] };
      }
    }
  }
}

export function controlFlow(node: Node, boundary: Node) {
  const guards: StepGuard[] = [];
  for (let child=node; child!==boundary;) {
    const parent=child.getParent();
    if (!parent || Node.isArrowFunction(parent) || Node.isFunctionExpression(parent) || Node.isFunctionDeclaration(parent)) break;
    if (Node.isBlock(parent)) {
      if (!prefixes.has(child)) analyzeBlock(parent.getStatements());
      const prefix=prefixes.get(child);
      if (prefix?.stopped) return { stopped:true, guards:[] };
      if (prefix?.guards.length) guards.unshift(...prefix.guards);
    } else if (Node.isIfStatement(parent) || Node.isConditionalExpression(parent)) {
      const then = Node.isIfStatement(parent) ? parent.getThenStatement() : parent.getWhenTrue();
      const other = Node.isIfStatement(parent) ? parent.getElseStatement() : parent.getWhenFalse();
      const truth=literal(Node.isIfStatement(parent) ? parent.getExpression() : parent.getCondition());
      if ((truth===false && child===then) || (truth===true && child===other)) return {stopped:true,guards:[]};
      if (truth===undefined && (child===then || child===other)) guards.unshift({kind:child===then ? "then":"else",line:parent.getStartLineNumber(),offset:parent.getStart()});
    } else if (Node.isForStatement(parent) || Node.isForOfStatement(parent) || Node.isForInStatement(parent) ||
               Node.isDoStatement(parent) || Node.isWhileStatement(parent)) {
      if (parent.getStatement()===child) guards.unshift({kind:"loop",line:parent.getStartLineNumber()});
    } else if (Node.isTryStatement(parent) && parent.getCatchClause() && parent.getTryBlock()===child) {
      guards.unshift({kind:"try",line:parent.getStartLineNumber()});
    }
    child=parent;
  }
  return { stopped:false, guards };
}
