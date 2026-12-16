import { Node, SyntaxKind, VariableDeclarationKind, type CallExpression, type MethodDeclaration } from "ts-morph";

type Model = {id:string; name:string};
type Sources = {
  injected: (field:string) => Model|undefined;
  parameter: (name:string) => Model|undefined;
  returned: (field:string|undefined, method:string) => Model|undefined;
};

function local(node:Node) {
  if (!Node.isIdentifier(node)) return;
  const refs=node.getSymbol()?.getDeclarations();
  return refs?.length===1 ? refs[0] : undefined;
}

// Follow only wrappers that can form an assignment target. Passing the row
// through an options object or array is a read, even inside a transaction.
function assignmentTarget(node:Node):boolean {
  const p=node.getParent();
  if (Node.isBinaryExpression(p)) return p.getLeft()===node &&
    p.getOperatorToken().getKind()>=SyntaxKind.FirstAssignment && p.getOperatorToken().getKind()<=SyntaxKind.LastAssignment;
  if (Node.isForOfStatement(p) || Node.isForInStatement(p)) return p.getInitializer()===node;
  if (Node.isPostfixUnaryExpression(p) || Node.isPrefixUnaryExpression(p)) {
    return p.getOperatorToken()===SyntaxKind.PlusPlusToken || p.getOperatorToken()===SyntaxKind.MinusMinusToken;
  }
  if (Node.isParenthesizedExpression(p) || Node.isNonNullExpression(p) || Node.isAsExpression(p) ||
      Node.isTypeAssertion(p) || Node.isShorthandPropertyAssignment(p) || Node.isArrayLiteralExpression(p) ||
      Node.isObjectLiteralExpression(p) || Node.isSpreadAssignment(p) || Node.isSpreadElement(p) ||
      (Node.isPropertyAssignment(p) && p.getInitializer()===node)) return assignmentTarget(p);
  return false;
}

// Keep the receiver tied to one identifier. A conditional load into a
// nullable local can have only one successful assignment, even across catch.
function initializer(variable:Node, method:MethodDeclaration, use:Node) {
  if (!Node.isVariableDeclaration(variable) || !Node.isIdentifier(variable.getNameNode())) return;
  const kind=variable.getVariableStatement()?.getDeclarationKind();
  const init=variable.getInitializer();
  if (kind===VariableDeclarationKind.Const) return init;
  if (kind!==VariableDeclarationKind.Let || (init && !Node.isNullLiteral(init))) return;
  const writes=method.getDescendantsOfKind(SyntaxKind.Identifier).filter(id=>{
    if (id.getText()!==variable.getName() || id===variable.getNameNode() || !assignmentTarget(id)) return false;
    const parent=id.getParent();
    return Node.isShorthandPropertyAssignment(parent)
      ? parent.getValueSymbol()?.getDeclarations().includes(variable) ?? true
      : local(id)===variable;
  });
  if (writes.length!==1 || writes[0].getStart()>use.getStart()) return;
  const assignment=writes[0].getParent();
  if (Node.isBinaryExpression(assignment) && assignment.getLeft()===writes[0] &&
      assignment.getOperatorToken().getKind()===SyntaxKind.EqualsToken) return assignment.getRight();
}

function row(receiver:Node,method:MethodDeclaration,sources:Sources) {
  const ref=local(receiver);
  if (!ref) return;
  if (Node.isParameterDeclaration(ref) && ref.getParent()===method) {
    const name=ref.getTypeNode()?.getText();
    return name && /^[\w$]+$/.test(name) ? sources.parameter(name) : undefined;
  }
  if (Node.isBindingElement(ref)) {
    const pattern=ref.getParent();
    const variable=pattern.getParent();
    if (!Node.isArrayBindingPattern(pattern) || pattern.getElements()[0]!==ref ||
        ref.getInitializer() || ref.getDotDotDotToken() || !Node.isVariableDeclaration(variable) ||
        variable.getVariableStatement()?.getDeclarationKind()!==VariableDeclarationKind.Const) return;
    const load=variable.getInitializer()?.asKind(SyntaxKind.AwaitExpression)?.getExpression().asKind(SyntaxKind.CallExpression);
    const field=load?.getExpression().getText().match(/^this\.([\w$]+)\.(?:upsert|findOrCreate|findCreateFind)$/)?.[1];
    return field ? sources.injected(field) : undefined;
  }
  const init=initializer(ref,method,receiver);
  if (!Node.isAwaitExpression(init)) return;
  const load=init.getExpression();
  if (!Node.isCallExpression(load)) return;
  const target=load.getExpression().getText().match(/^this\.(?:([\w$]+)\.)?([\w$]+)$/);
  if (!target) return;
  const [,field,op]=target;
  if (field && /^(findByPk|findOne|create)$/.test(op)) {
    const model=sources.injected(field);
    if (model) {
      const options=load.getArguments()[op==="findOne"?0:1];
      if (options && (!Node.isObjectLiteralExpression(options) ||
          options.getProperties().some(p=>{
            if (Node.isShorthandPropertyAssignment(p)) return p.getName()==="raw";
            if (!Node.isPropertyAssignment(p) || p.getName().startsWith("[")) return true;
            return p.getName().replace(/['"]/g,"")==="raw" && p.getInitializer()?.getKind()!==SyntaxKind.FalseKeyword;
          }))) return;
      return model;
    }
  }
  return sources.returned(field,op);
}

// Only identify the model's own literal table. Dynamic table names, stored
// procedure bodies and interpolated joins supply no additional relations.
function query(call:CallExpression,receiver:Node,sources:Sources) {
  const ref=local(receiver);
  const origin=ref && Node.isVariableDeclaration(ref) && ref.getVariableStatement()?.getDeclarationKind()===VariableDeclarationKind.Const
    ? ref.getInitializer() : receiver;
  const field=origin?.getText().match(/^this\.([\w$]+)\.sequelize$/)?.[1];
  if (!field) return;
  const model=sources.injected(field);
  if (!model) return;
  const arg=call.getArguments()[0];
  if (!arg) return;
  let sql="";
  if (Node.isStringLiteral(arg) || Node.isNoSubstitutionTemplateLiteral(arg)) sql=arg.getLiteralText();
  else if (Node.isTemplateExpression(arg)) {
    sql=arg.getHead().getLiteralText();
    for (const span of arg.getTemplateSpans()) {
      if (!/^[A-Z]\w*\.[A-Z][A-Z_0-9]*$/.test(span.getExpression().getText())) break;
      sql+="?"+span.getLiteral().getLiteralText();
    }
  }
  // Ignore strings when matching FROM. Reject comments, compound queries
  // and a truncated identifier at an interpolation boundary.
  if (/--|\/\*|;[\s\S]*\S/.test(sql)) return;
  const clean=sql.replace(/'(?:''|[^'])*'/g,"''");
  const target=clean.match(/^\s*(SELECT\b[^;]*?\bFROM|UPDATE|INSERT\s+INTO|DELETE\s+FROM)\s+("?\w+"?)(?=\s|[;(]|$)/i);
  if (!target || target[2].replaceAll('"',"")!==model.name || (Node.isTemplateExpression(arg) && target[0].length===clean.length)) return;
  const verb=target[1].split(/\s/)[0].toUpperCase();
  return {model,operation:"SQL "+verb,read:verb==="SELECT"};
}

export function sequelizeEffect(call:CallExpression,method:MethodDeclaration,sources:Sources) {
  const member=call.getExpression();
  if (!Node.isPropertyAccessExpression(member)) return;
  const op=member.getName();
  if (op==="query") return query(call,member.getExpression(),sources);
  if (!/^(save|update|destroy|restore|increment|decrement|reload)$/.test(op)) return;
  const model=row(member.getExpression(),method,sources);
  if (model) return {model,operation:op,read:op==="reload"};
}
