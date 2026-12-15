import {Node,VariableDeclarationKind,type Decorator,type SourceFile} from "ts-morph";

type Usage={name:string;args:Node[];decorator:Decorator;definition:Node};
type Factory={body:Node;parameters:string[]};
const known=new WeakMap<SourceFile,Map<string,{name:string;factory?:Factory}>>();

function lookup(file:SourceFile,key:string,files:Map<SourceFile,string>):{name:string;factory?:Factory} {
  let cache=known.get(file);
  if (!cache) known.set(file,cache=new Map());
  const hit=cache.get(key);
  if(hit) return hit;
  let source=file;
  let name=key;
  for(const entry of file.getImportDeclarations()) {
    const imported=entry.getNamedImports().find(n=>(n.getAliasNode()?.getText() ?? n.getName())===key);
    if(!imported || imported.isTypeOnly() || entry.isTypeOnly()) continue;
    if(entry.getModuleSpecifierValue().startsWith("@nestjs/")) {
      const result={name:imported.getName()};
      cache.set(key,result);
      return result;
    }
    const target=entry.getModuleSpecifierSourceFile();
    if(!target || !files.has(target)) {cache.set(key,{name:key});return {name:key};}
    source=target;
    name=imported.getName();
    break;
  }
  const variable=source.getVariableDeclaration(name);
  const value=variable?.getVariableStatement()?.getDeclarationKind()===VariableDeclarationKind.Const ?
    variable.getInitializer() : undefined;
  const fn=Node.isArrowFunction(value) || Node.isFunctionExpression(value) ? value : source.getFunction(name);
  const body=fn?.getBody();
  const stmt=body && Node.isBlock(body) && body.getStatements().length===1 ? body.getStatements()[0] : undefined;
  const expr=Node.isReturnStatement(stmt) ? stmt.getExpression() : body;
  const factory=fn && Node.isCallExpression(expr) && expr.getExpression().getText()==="applyDecorators"
    ? {body:expr,parameters:fn.getParameters().map(p=>p.getName())} : undefined;
  const result={name:key,factory};
  cache.set(key,result);
  return result;
}

// Expand explicit applyDecorators calls only. A decorator name by itself does
// not establish what an arbitrary factory returns.
export function decoratorUses(owner:{getDecorators():Decorator[]},files:Map<SourceFile,string>) {
  const uses:Usage[]=[];
  for(const decorator of owner.getDecorators()) {
    const {name,factory}=lookup(decorator.getSourceFile(),decorator.getName(),files);
    const args=decorator.getArguments();
    if(!factory || !Node.isCallExpression(factory.body)) {
      uses.push({name,decorator,args,definition:decorator});
      continue;
    }
    for(const inner of factory.body.getArguments()) {
      if(!Node.isCallExpression(inner) || !Node.isIdentifier(inner.getExpression())) continue;
      const key=inner.getExpression().getText();
      const kind=lookup(inner.getSourceFile(),key,files).name;
      const values=inner.getArguments().map(n=>{
        const at=Node.isIdentifier(n) ? factory.parameters.indexOf(n.getText()) : -1;
        return at>=0 ? args[at] ?? n : n;
      });
      uses.push({name:kind,args:values,decorator,definition:inner});
    }
  }
  return uses;
}
