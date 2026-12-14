import { Node, SyntaxKind, type ClassDeclaration, type SourceFile } from "ts-morph";
import type { TestSite } from "../core/test-evidence.js";

// Only accept declarations already indexed from production files. An import
// specifier, local variable or mocked method with the same spelling is not enough.
export function testLinks<T extends { id:string }>(file:SourceFile, classes:Map<ClassDeclaration,T>,
  methodId:(owner:T,name:string)=>string) {
  const links = new Map<string,TestSite[]>();
  const owners = new Set<ClassDeclaration>();
  const record = (id:string, basis:TestSite["basis"], node:Node) => {
    const sites = links.get(id) ?? [];
    const line = node.getStartLineNumber();
    if (!sites.some(s=>s.line===line && s.basis===basis)) sites.push({basis,line});
    links.set(id,sites);
  };
  const ownerOf = (node:Node) => {
    const symbol = node.getSymbol();
    const declarations = (symbol?.getAliasedSymbol() ?? symbol)?.getDeclarations();
    const owner = declarations?.length===1 && declarations[0];
    if (owner && Node.isClassDeclaration(owner) && classes.has(owner)) return owner;
  };
  for (const declaration of file.getImportDeclarations()) {
    const bindings = declaration.getNamedImports().map(item=>item.getAliasNode() ?? item.getNameNode());
    const primary = declaration.getDefaultImport();
    if (primary) bindings.push(primary);
    for (const binding of bindings) {
      const owner = ownerOf(binding);
      if (!owner) continue;
      owners.add(owner);
      record(classes.get(owner)!.id,"import",binding);
    }
  }
  if (!owners.size) return links;
  for (const node of file.getDescendantsOfKind(SyntaxKind.VariableDeclaration)) {
    const type = node.getTypeNode();
    const init = node.getInitializer();
    const ref = type && Node.isTypeReference(type) ? type.getTypeName() :
      init && Node.isNewExpression(init) ? init.getExpression() : undefined;
    const owner = ref && ownerOf(ref);
    if (owner && owners.has(owner)) record(classes.get(owner)!.id,"declaration",node);
  }
  for (const call of file.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const access = call.getExpression();
    if (!Node.isPropertyAccessExpression(access)) continue;
    const methods = access.getNameNode().getSymbol()?.getDeclarations();
    if (!methods?.length || !methods.every(Node.isMethodDeclaration)) continue;
    const owner = methods[0].getParent();
    if (!Node.isClassDeclaration(owner) || !owners.has(owner) || methods.some(m=>m.getParent()!==owner)) continue;
    record(methodId(classes.get(owner)!,access.getName()),"call",access.getNameNode());
  }
  return links;
}
