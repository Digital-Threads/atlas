import {Node, SyntaxKind} from "ts-morph";

// Only normalize static property paths. Whitespace and comments between
// their tokens are trivia, but calls, optional access and computed keys
// must retain their original semantics. Keep the source nodes for evidence.
export function memberExpression(node:Node):string {
  const text=node.getText();
  if(!Node.isPropertyAccessExpression(node) || !/[\s/]/.test(text))return text;
  const parts:string[]=[];
  let current:Node=node;
  while(Node.isPropertyAccessExpression(current)) {
    if(current.hasQuestionDotToken() || !Node.isIdentifier(current.getNameNode()))return text;
    parts.push(current.getName());
    current=current.getExpression();
  }
  if(!Node.isIdentifier(current) && current.getKind()!==SyntaxKind.ThisKeyword)return text;
  parts.push(current.getText());
  return parts.reverse().join(".");
}
