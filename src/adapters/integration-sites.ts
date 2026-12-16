import { Node, SyntaxKind, type ClassDeclaration, type MethodDeclaration } from "ts-morph";
import type { IntegrationSite } from "../core/types.js";

// Keep only named package imports. Never serialize constructor arguments,
// credentials, URLs, payloads, local aliases or the value of a flag.
function imported(node:Node|undefined) {
  if(!Node.isIdentifier(node))return;
  const declarations=node.getSymbol()?.getDeclarations();
  if(declarations?.length!==1 || !Node.isImportSpecifier(declarations[0]))return;
  const spec=declarations[0],entry=spec.getImportDeclaration();
  if(spec.isTypeOnly() || entry.isTypeOnly())return;
  const source=entry.getModuleSpecifierValue();
  if(!/^(?:@[\w.-]+\/)?[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/.test(source))return;
  return {module:source,symbol:spec.getName()};
}

function clientFields(owner:ClassDeclaration) {
  const found=new Map<string,Node[]>();
  function assign(name:string,value:Node) {
    const values=found.get(name)??[];
    values.push(value);
    found.set(name,values);
  }
  for(const field of owner.getProperties()) {
    if(field.isStatic())continue;
    const init=field.getInitializer();
    if(init)assign(field.getName(),init);
  }
  for(const write of owner.getDescendantsOfKind(SyntaxKind.BinaryExpression)) {
    const left=write.getLeft();
    if(write.getOperatorToken().getKind()!==SyntaxKind.EqualsToken || !Node.isPropertyAccessExpression(left) ||
      left.getExpression().getKind()!==SyntaxKind.ThisKeyword || write.getFirstAncestorByKind(SyntaxKind.ClassDeclaration)!==owner)continue;
    assign(left.getName(),write.getRight());
  }
  const clients=new Map<string,{module:string;symbol:string;created:number}>();
  for(const [key,values] of found) {
    if(values.length!==1 || !Node.isNewExpression(values[0]))continue;
    const init=values[0],ref=imported(init.getExpression());
    if(ref && /Client$/.test(ref.symbol))clients.set(key,{...ref,created:init.getStartLineNumber()});
  }
  return clients;
}

// Only accept a one-hop helper that passes its first parameter directly
// to the producer. A method named send alone does not establish a contract.
function forwards(owner:ClassDeclaration,name:string) {
  const helper=owner.getMethod(name);
  const arg=helper?.getParameters()[0];
  if(!arg || !helper || helper.isStatic())return false;
  return helper.getDescendantsOfKind(SyntaxKind.CallExpression).some(call=>{
    const first=call.getArguments()[0];
    return /^this\.\w+\.sendAwaitable$/.test(call.getExpression().getText()) &&
      Node.isIdentifier(first) && first.getSymbol()===arg.getSymbol();
  });
}

export function integrationReader(owner:ClassDeclaration) {
  const clients=/new\s+\w+\s*(?:<[^>]*>)?\s*\(/.test(owner.getText()) ? clientFields(owner) : new Map<string,never>();
  const hasProducer=owner.getText().includes("sendAwaitable");
  return (method:MethodDeclaration)=>{
    const sites:IntegrationSite[]=[];
    for(const d of method.getDecorators()) {
      if(d.getArguments().length!==1 || imported(d.getCallExpression()?.getExpression())?.symbol!=="ContractHandler")continue;
      const ref=imported(d.getArguments()[0]);
      if(ref)sites.push({...ref,kind:"receive",line:d.getStartLineNumber()});
    }
    if(!method.isStatic() && (clients.size || hasProducer)) {
      for(const call of method.getBody()?.getDescendantsOfKind(SyntaxKind.CallExpression)??[]) {
        if(call.getFirstAncestorByKind(SyntaxKind.MethodDeclaration)!==method ||
          call.getFirstAncestorByKind(SyntaxKind.FunctionExpression) || call.getFirstAncestorByKind(SyntaxKind.FunctionDeclaration))continue;
        const expression=call.getExpression().getText();
        const match=/^this\.(\w+)\.(\w+)$/.exec(expression);
        const sdk=match && clients.get(match[1]);
        if(sdk && match)sites.push({...sdk,kind:"client",operation:match[2],line:call.getStartLineNumber()});
        const local=/^this\.(\w+)$/.exec(expression);
        if(!local && match?.[2]!=="sendAwaitable")continue;
        const ref=imported(call.getArguments()[0]);
        if(ref && (!local || forwards(owner,local[1])))sites.push({...ref,kind:"send",line:call.getStartLineNumber()});
      }
    }
    return sites.length?sites:undefined;
  };
}
