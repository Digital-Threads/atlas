import {responseReads} from "./remote-calls.js";
import { Node, SyntaxKind, VariableDeclarationKind, type CallExpression } from "ts-morph";
import type { DataFields } from "../core/types.js";

// Only follow a local object when there is one literal assignment and no
// earlier escape or mutation. This also covers a guarded assignment used inside a transaction.
// It is a possible input, never a claim that the guard ran or the write succeeded.
function localInput(arg:Node) {
  if (!Node.isIdentifier(arg)) return;
  const declarations=arg.getSymbol()?.getDeclarations();
  if (declarations?.length!==1 || !Node.isVariableDeclaration(declarations[0])) return;
  const variable=declarations[0];
  const kind=variable.getVariableStatement()?.getDeclarationKind();
  if (kind!==VariableDeclarationKind.Const && kind!==VariableDeclarationKind.Let) return;
  const block=variable.getFirstAncestorByKind(SyntaxKind.Block);
  if (!block || !Node.isIdentifier(variable.getNameNode()) || variable.getStart()>arg.getStart()) return;
  const consumer=arg.getFirstAncestor(Node.isFunctionLikeDeclaration);
  let init=variable.getInitializer();
  for (const id of block.getDescendantsOfKind(SyntaxKind.Identifier)) {
    if (id===arg || id===variable.getNameNode() || id.getText()!==arg.getText()) continue;
    const parent=id.getParent();
    // A later read in this consumer (e.g. using the saved ID in a
    // notification) cannot affect the input. Reject later reassignments:
    // the consumer might run asynchronously.
    if (consumer && id.getStart()>arg.getEnd() && id.getFirstAncestor(Node.isFunctionLikeDeclaration)===consumer) {
      if (Node.isShorthandPropertyAssignment(parent)) continue;
      if (Node.isPropertyAccessExpression(parent) && parent.getExpression()===id) {
        const use=parent.getParent();
        if (Node.isPropertyAssignment(use) && use.getInitializer()===parent) continue;
        if (Node.isBinaryExpression(use) && use.getLeft()===parent &&
            [SyntaxKind.BarBarToken,SyntaxKind.QuestionQuestionToken].includes(use.getOperatorToken().getKind())) continue;
      }
    }
    // In a shorthand property TS binds the identifier to the new property.
    if (Node.isShorthandPropertyAssignment(parent)) return;
    if (id.getSymbol()?.getDeclarations()[0]!==variable) continue;
    if (init || id.getStart()>arg.getStart() || !Node.isBinaryExpression(parent) ||
        parent.getLeft()!==id || parent.getOperatorToken().getKind()!==SyntaxKind.EqualsToken) return;
    if (id.getAncestors().some(n=>n!==block && n.getStart()>block.getStart() &&
        (Node.isFunctionLikeDeclaration(n) || Node.isClassDeclaration(n)))) return;
    init=parent.getRight();
  }
  return Node.isObjectLiteralExpression(init) ? init : undefined;
}

// A literal key in an ORM options object is a source hint. Do not equate
// property names with physical columns, or descend into nested relations.
export function dataFields(call:CallExpression,orm:string):DataFields|undefined {
  const expr=call.getExpression();
  if(!Node.isPropertyAccessExpression(expr))return;
  const op=expr.getName();
  const result:DataFields={};
  function add(role:keyof DataFields,name:string) {
    if(!/^[A-Za-z_$][\w$]*$/.test(name))return;
    const names=result[role]??=[];
    if(!names.includes(name))names.push(name);
  }
  function keys(value:Node|undefined,role:keyof DataFields) {
    if(Node.isArrayLiteralExpression(value)) {
      for(const field of value.getElements())if(Node.isStringLiteral(field))add(role,field.getLiteralValue());
    }
    if(!Node.isObjectLiteralExpression(value))return;
    for(const prop of value.getProperties()) {
      if(!Node.isPropertyAssignment(prop) && !Node.isShorthandPropertyAssignment(prop))continue;
      if(role==="select" && Node.isPropertyAssignment(prop) && prop.getInitializer()?.getText()==="false")continue;
      add(role,prop.getName().replace(/^['"]|['"]$/g,""));
    }
  }
  if (orm==="sequelize" && /^(findByPk|findOne)$/.test(op)) {
    for (const read of responseReads(call,true)) add("result",read.field);
  }
  for(const [position,arg] of call.getArguments().entries()) {
    if(!Node.isObjectLiteralExpression(arg)) {
      if(orm==="sequelize" && !position && /^(create|upsert|update)$/.test(op))keys(localInput(arg),"input");
      continue;
    }
    if(orm==="sequelize" && !position && /^(?:create|upsert|update)$/.test(op))keys(arg,"data");
    else if(orm==="typeorm" && (!position && /^(?:insert|save|upsert)$/.test(op) || position===1 && op==="update"))keys(arg,"data");
    else if(orm==="typeorm" && !position && /^(?:findBy|findOneBy|update|delete)$/.test(op))keys(arg,"where");
    else if(orm==="drizzle" && (op==="values" || op==="set"))keys(arg,"data");
    else for(const prop of arg.getProperties()) {
      if(!Node.isPropertyAssignment(prop))continue;
      const name=prop.getName().replace(/^['"]|['"]$/g,"");
      if(name==="where")keys(prop.getInitializer(),"where");
      if(name==="select" || name==="attributes")keys(prop.getInitializer(),"select");
      if(orm==="prisma" && ["data","create","update"].includes(name))keys(prop.getInitializer(),"data");
    }
  }
  return Object.keys(result).length ? result : undefined;
}
