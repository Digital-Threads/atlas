import { posix } from "node:path";
import { Node, Project, SyntaxKind, VariableDeclarationKind, type SourceFile } from "ts-morph";
import type { GraphBuilder } from "../core/graph.js";
import type { AdapterContext } from "./adapter.js";
import { sourcePreview } from "./source-preview.js";
import { isTestSource } from "./nest-applications.js";

const property=(object:Node|undefined,name:string)=>Node.isObjectLiteralExpression(object)
  ? object.getProperty(name)?.asKind(SyntaxKind.PropertyAssignment)?.getInitializer() : undefined;
const location=(node:Node)=>({file:node.getSourceFile().getFilePath().slice(1),
  startLine:node.getStartLineNumber(),endLine:node.getEndLineNumber()});

// Inspect unary handler factories without loading generated code. Registration
// objects are useful for navigation, but cannot prove a client destination.
export async function grpcJsHandlers(context:AdapterContext,builder:GraphBuilder) {
  if(!context.packages?.has("@grpc/grpc-js") || context.packages.has("@nestjs/core"))return;
  const project=new Project({useInMemoryFileSystem:true,skipAddingFilesFromTsConfig:true,skipFileDependencyResolution:true,skipLoadingLibFiles:true});
  const files=new Map<string,SourceFile>();
  for(const file of context.files) {
    if(!/\.[jt]s$/.test(file.path) || /\.d\.ts$/.test(file.path) || isTestSource(file.path))continue;
    const source=await context.readFile(file);
    if(!/implementation|Service|unary|class\s/.test(source))continue;
    files.set(file.path,project.createSourceFile("/"+file.path,source));
  }
  function named(n:Node|undefined) {
    if(!Node.isIdentifier(n))return;
    const defs=n.getSymbol()?.getDeclarations();
    const ref=defs?.length===1?defs[0]:undefined;
    if(!Node.isImportSpecifier(ref)||ref.isTypeOnly()||ref.getImportDeclaration().isTypeOnly())return;
    const spec=ref.getImportDeclaration().getModuleSpecifierValue();
    const path=posix.join(posix.dirname(location(n).file),spec.replace(/\.js$/,""));
    const file=spec.startsWith(".")?files.get(path+".ts")??files.get(path+".js"):undefined;
    return {name:ref.getName(),file,spec};
  }
  function constant(decl:Node|undefined){
    if(!Node.isVariableDeclaration(decl) || decl.getVariableStatement()?.getDeclarationKind()!==VariableDeclarationKind.Const)return;
    return decl.getInitializer();
  }
  function register(def:Node|undefined,impl:Node|undefined){
    const imported=named(def);
    const alias=imported?.file?.getVariableDeclaration(imported.name);
    const definition=alias?.isExported()?named(constant(alias)):imported;
    if(!definition || !definition.name.endsWith("Service") || !Node.isCallExpression(impl))return;
    const service=definition.name.slice(0,-7);
    const factory=named(impl.getExpression());
    const fn=factory?.file?.getFunction(factory.name);
    if(!fn?.isExported())return;
    const returns=fn.getStatements().filter(Node.isReturnStatement);
    const map=returns.length===1?returns[0].getExpression():undefined;
    if(!Node.isObjectLiteralExpression(map) || map.getProperties().some(p=>!Node.isPropertyAssignment(p)))return;
    const first=impl.getArguments()[0];
    const defs=Node.isIdentifier(first)?first.getSymbol()?.getDeclarations():undefined;
    const arg=defs?.length===1?constant(defs[0]):first;
    const target=Node.isNewExpression(arg)?named(arg.getExpression()):undefined;
    const owner=target?.file?.getClass(target.name);
    const param=fn.getParameters()[0];
    for(const entry of map.getProperties()){
      if(!Node.isPropertyAssignment(entry))continue;
      const call=entry.getInitializer();
      if(!Node.isCallExpression(call) || named(call.getExpression())?.name!=="unary")continue;
      const [,method,handler]=call.getArguments();
      if(!Node.isStringLiteral(method) || !Node.isArrowFunction(handler))continue;
      const match=method.getLiteralText().match(/^([A-Za-z_]\w*)\/([A-Za-z_]\w*)$/);
      if(!match || match[1]!==service || entry.getName()!==match[2].replace(/^./,c=>c.toLowerCase()))continue;
      const site=location(entry),label=service+"."+entry.getName();
      const id="method:grpc-js:"+label+"@"+site.file+"#"+site.startLine;
      builder.addNode({id,type:"method",label,name:entry.getName(),framework:"grpc-js",file:site.file,
        source:"ast",sourceLocation:site,metadata:{sourcePreview:sourcePreview(entry),
          grpcFactory:{service,rpc:match[2],line:site.startLine,registration:location(impl)}}});
      builder.addEdge({from:"file:"+site.file,to:id,type:"declares"});
      if(!param || !owner?.isExported())continue;
      for(const use of handler.getDescendantsOfKind(SyntaxKind.CallExpression)){
        const member=use.getExpression();
        if(!Node.isPropertyAccessExpression(member) ||
            member.getExpression().getSymbol()?.getDeclarations()[0]!==param ||
            use.getFirstAncestorByKind(SyntaxKind.ArrowFunction)!==handler)continue;
        const method=owner.getInstanceMethod(member.getName());
        if(!method?.getBody())continue;
        const here=location(method),name=target!.name+"."+method.getName();
        const to="method:"+name+"@"+here.file;
        builder.addNode({id:to,type:"method",label:name,name:method.getName(),framework:"grpc-js",file:here.file,
          source:"ast",sourceLocation:here,metadata:{sourcePreview:sourcePreview(method)}});
        builder.addEdge({from:"file:"+here.file,to,type:"declares"});
        builder.addEdge({from:id,to,type:"calls",label:"call:"+use.getStart(),source:"heuristic",metadata:{evidence:location(use)}});
      }
    }
  }
  for(const file of files.values()){
    if(!file.getFullText().includes("implementation"))continue;
    for(const obj of file.getDescendantsOfKind(SyntaxKind.ObjectLiteralExpression)){
      if(!Node.isArrayLiteralExpression(obj.getParent()) || obj.getProperties().some(p=>!Node.isPropertyAssignment(p)))continue;
      register(property(obj,"definition"),property(obj,"implementation"));
    }
  }
}
