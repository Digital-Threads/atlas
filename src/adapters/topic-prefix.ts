import {Node, SyntaxKind, VariableDeclarationKind, type SourceFile} from "ts-morph";

// Record a symbolic expression, never an environment value. A channel
// still needs an explicit binding and a matching subscriber in the workspace.
export function prefixedTopic(input:Node|undefined,files:Map<SourceFile,string>) {
  function declaration(node:Node) {
    if(!Node.isIdentifier(node))return;
    const symbol=node.getSymbol();
    const decls=(symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations();
    if(decls?.length===1 && files.has(decls[0].getSourceFile()))return decls[0];
  }
  function constant(node:Node|undefined):Node|undefined {
    if(!node || !Node.isIdentifier(node))return node;
    const variable=declaration(node);
    if(variable && Node.isVariableDeclaration(variable) &&
      variable.getVariableStatement()?.getDeclarationKind()===VariableDeclarationKind.Const)return variable.getInitializer();
  }
  const value=constant(input);
  if(!value || !Node.isBinaryExpression(value) || value.getOperatorToken().getKind()!==SyntaxKind.PlusToken)return;
  const suffix=value.getRight();
  if(!Node.isStringLiteral(suffix) || !/^[\w.-]+$/.test(suffix.getLiteralText()))return;
  const left=constant(value.getLeft());
  if (left && Node.isBinaryExpression(left)) {
    if (![SyntaxKind.BarBarToken,SyntaxKind.QuestionQuestionToken].includes(left.getOperatorToken().getKind()) ||
      !Node.isStringLiteral(left.getRight()) || left.getRight().getText().length!==2) return;
    const source=left.getLeft();
    const key=source.getText().match(/^process\.env\.([A-Z][A-Z0-9_]*)$/)?.[1];
    if (!key || source.getFirstDescendantByKind(SyntaxKind.Identifier)?.getSymbol()?.getDeclarations()
      .some(n=>!n.getSourceFile().isDeclarationFile())) return;
    return {key,suffix:suffix.getLiteralText()};
  }
  if(!left || !Node.isCallExpression(left) || left.getArguments().length)return;
  const fn=declaration(left.getExpression());
  if(!fn || !Node.isFunctionDeclaration(fn) || fn.isAsync() || fn.isGenerator() || fn.getParameters().length)return;
  const body=fn.getBody();
  if(!body || !Node.isBlock(body))return;
  const parts=body.getStatements();
  const first=parts[0],last=parts.at(-1);
  if(!first || !Node.isVariableStatement(first) || first.getDeclarationKind()!==VariableDeclarationKind.Const ||
    first.getDeclarations().length!==1 || !last || !Node.isReturnStatement(last))return;
  const variable=first.getDeclarations()[0], init=variable.getInitializer();
  if(!init || !Node.isBinaryExpression(init) || init.getOperatorToken().getKind()!==SyntaxKind.BarBarToken ||
    !/^(['"])\1$/.test(init.getRight().getText()) || last.getExpression()?.getText()!==variable.getName())return;
  const source=init.getLeft();
  const key=source.getText().match(/^process\.env\.([A-Z][A-Z0-9_]*)$/)?.[1];
  if(!key || source.getFirstDescendantByKind(SyntaxKind.Identifier)?.getSymbol()?.getDeclarations()
    .some(n=>!n.getSourceFile().isDeclarationFile()))return;
  // Allow only empty fallbacks for unset/disabled prefixes.
  for(const branch of parts.slice(1,-1)) {
    if(!Node.isIfStatement(branch) || branch.getElseStatement())return;
    const yes=branch.getThenStatement();
    const guard=Node.isBlock(yes) && yes.getStatements().length===1 ? yes.getStatements()[0] : yes;
    if(!Node.isReturnStatement(guard) || !/^(['"])\1$/.test(guard.getExpression()?.getText() ?? ""))return;
    const valid=(expr:Node):boolean=>{
      if(Node.isPrefixUnaryExpression(expr))return expr.getOperatorToken()===SyntaxKind.ExclamationToken && expr.getOperand().getText()===variable.getName();
      if(!Node.isBinaryExpression(expr))return false;
      if(expr.getOperatorToken().getKind()===SyntaxKind.BarBarToken)return valid(expr.getLeft()) && valid(expr.getRight());
      return expr.getOperatorToken().getKind()===SyntaxKind.EqualsEqualsEqualsToken && expr.getLeft().getText()===variable.getName() &&
        /^(['"])(?:undefined|null|0|false)?\1$/.test(expr.getRight().getText());
    };
    if(!valid(branch.getExpression()))return;
  }
  return {key,suffix:suffix.getLiteralText()};
}
