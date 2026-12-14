import { Kind, parse, type FragmentDefinitionNode, type SelectionSetNode } from "graphql";
import { Node, type CallExpression, type SourceFile } from "ts-morph";
import { staticValue } from "./nest-operations.js";

type Files = Map<SourceFile, string>;

function property(node:Node | undefined, name:string, files:Files) {
  const obj = staticValue(node,files);
  if (!obj || !Node.isObjectLiteralExpression(obj)) return;
  const properties = obj.getProperties();
  if (properties.some(p=>Node.isSpreadAssignment(p) || (Node.isPropertyAssignment(p) && Node.isComputedPropertyName(p.getNameNode())))) return;
  const selected = properties.filter(p=>Node.isPropertyAssignment(p) && p.getName().replace(/^['"]|['"]$/g,"")===name);
  if (selected.length!==1 || !Node.isPropertyAssignment(selected[0])) return;
  return selected[0].getInitializer();
}

function literal(value: Node | undefined, files:Files) {
  const node = staticValue(value, files);
  if (node && (Node.isStringLiteral(node) || Node.isNoSubstitutionTemplateLiteral(node))) return node.getLiteralText();
}

// Only retain the root field identity. Request bodies, literals and variables never enter the graph.
function rootField(text:string, operationName?:string) {
  if (text.length > 65536) return;
  const document = parse(text,{noLocation:true,maxTokens:4000});
  const operations = document.definitions.filter(d=>d.kind===Kind.OPERATION_DEFINITION &&
    (operationName===undefined || d.name?.value===operationName));
  const operation=operations[0];
  if (operations.length!==1 || operation.kind!==Kind.OPERATION_DEFINITION || operation.directives?.length) return;
  const type = operation.operation[0].toUpperCase()+operation.operation.slice(1);
  const fragments=new Map<string,FragmentDefinitionNode>();
  for (const entry of document.definitions) {
    if (entry.kind===Kind.FRAGMENT_DEFINITION) {
      if (fragments.has(entry.name.value)) return;
      fragments.set(entry.name.value,entry);
    }
  }
  function single(set:SelectionSetNode,depth:number):string|undefined {
    const first=set.selections[0];
    if (depth>12 || set.selections.length!==1 || first.directives?.length) return;
    if (first.kind===Kind.FIELD) return first.name.value;
    const fragment=first.kind===Kind.FRAGMENT_SPREAD ? fragments.get(first.name.value) : first;
    if (!fragment || fragment.directives?.length || (fragment.typeCondition && fragment.typeCondition.name.value!==type)) return;
    return single(fragment.selectionSet,depth+1);
  }
  const field=single(operation.selectionSet,0);
  if (field) return {type,field};
}

export function graphqlBody(call:CallExpression, expression:string, files:Files) {
  let body=call.getArguments()[1];
  if (expression==="fetch") {
    const json=property(body,"body",files);
    if (!json || !Node.isCallExpression(json) || json.getExpression().getText()!=="JSON.stringify" || json.getArguments().length!==1) return;
    body=json.getArguments()[0];
  }
  const query=property(body,"query",files);
  if (!query) return;
  const text=literal(query,files);
  const name=property(body,"operationName",files);
  const operationName=literal(name,files);
  if (!text || (name && !operationName)) return {};
  try { return rootField(text,operationName) ?? {}; }
  catch { return {}; }
}
