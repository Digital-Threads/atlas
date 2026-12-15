import { posix } from "node:path";
import { Project, Node, type SourceFile } from "ts-morph";
import type { AdapterContext } from "./adapter.js";
import type { SourceLocation, WorkspaceLink } from "../core/types.js";

type Collection = NonNullable<WorkspaceLink["collection"]>;

function field(obj:Node | undefined,name:string) {
  if(!obj || !Node.isObjectLiteralExpression(obj)) return;
  const props=obj.getProperties();
  if(props.some(n=>Node.isSpreadAssignment(n) || Node.isComputedPropertyName(n.getNameNode()))) return;
  const values=props.filter(n=>!Node.isSpreadAssignment(n) && n.getName().replace(/^['"]|['"]$/g,"")===name);
  if(values.length===1 && Node.isPropertyAssignment(values[0])) return values[0].getInitializer();
}

function named(source:SourceFile, pkg:string, name:string) {
  return source.getImportDeclarations().some(i=>i.getModuleSpecifierValue()===pkg && !i.isTypeOnly() &&
    i.getNamedImports().some(n=>!n.isTypeOnly() && n.getName()===name && !n.getAliasNode()));
}

function location(file:string,node:Node):SourceLocation {
  return {file,startLine:node.getStartLineNumber(),endLine:node.getEndLineNumber()};
}

// These are registration sites, not a controller or proof of delivery.
// Limit resolution to scanned files. Do not execute the CMS configuration.
export async function payloadCollections(context:AdapterContext):Promise<Collection[]> {
  if(!context.packages?.has("payload") || !context.packages.has("@payloadcms/next")) return [];
  const files=new Map(context.files.map(file=>[file.path,file]));
  const configFile=files.get("src/payload.config.ts"),tsconfig=files.get("tsconfig.json");
  const routes=context.files.filter(f=>/^src\/app\/(?:\([^/]+\)\/)?api\/\[\.\.\.[\w-]+\]\/route\.ts$/.test(f.path));
  if(!configFile || !tsconfig || routes.length!==1) return [];
  let paths;
  try { paths=JSON.parse(await context.readFile(tsconfig))?.compilerOptions; } catch {return [];}
  const aliases=paths?.paths?.["@payload-config"];
  if(![".",undefined].includes(paths?.baseUrl) || !Array.isArray(aliases) || aliases.length!==1 ||
    !["./src/payload.config.ts","src/payload.config.ts"].includes(aliases[0])) return [];

  const project=new Project({useInMemoryFileSystem:true,skipLoadingLibFiles:true});
  const load=async(file:typeof configFile)=>project.getSourceFile("/"+file.path) ??
    project.createSourceFile("/"+file.path,await context.readFile(file));
  const route=await load(routes[0]);
  const config=route.getImportDeclarations().find(i=>i.getModuleSpecifierValue()==="@payload-config" && !i.isTypeOnly())?.getDefaultImport();
  const get=route.getVariableDeclaration("GET");
  if(!config || !get?.getVariableStatement()?.isExported() || !named(route,"@payloadcms/next/routes","REST_GET") ||
      get.getInitializer()?.getText()!=="REST_GET("+config.getText()+")") return [];
  const source=await load(configFile);
  const exported=source.getExportAssignments().find(n=>!n.isExportEquals())?.getExpression();
  if(!named(source,"payload","buildConfig") || !exported || !Node.isCallExpression(exported) ||
    exported.getExpression().getText()!=="buildConfig") return [];
  const options=exported.getArguments()[0];
  if(!options || !Node.isObjectLiteralExpression(options) || options.getProperty("routes")) return [];
  const collections=field(options,"collections");
  if(!collections || !Node.isArrayLiteralExpression(collections)) return [];
  const result:Collection[]=[];
  for(const ref of collections.getElements()) {
    if(!Node.isIdentifier(ref)) continue;
    const imports=source.getImportDeclarations().flatMap(i=>i.isTypeOnly()?[]:i.getNamedImports().filter(
      n=>!n.isTypeOnly() && (n.getAliasNode() ?? n.getNameNode()).getText()===ref.getText()));
    if(imports.length!==1) continue;
    const target=imports[0].getImportDeclaration().getModuleSpecifierValue();
    if(!target.startsWith("./collections/")) continue;
    const file=files.get(posix.join("src",target+".ts"));
    if(!file || !file.path.startsWith("src/collections/")) continue;
    const declaration=(await load(file)).getVariableDeclaration(imports[0].getName());
    if(!declaration?.getVariableStatement()?.isExported()) continue;
    const slug=field(declaration.getInitializer(),"slug");
    if(!slug || !Node.isStringLiteral(slug) || !/^[\w-]+$/.test(slug.getLiteralText())) continue;
    result.push({slug:slug.getLiteralText(),route:location(routes[0].path,get),registration:location(configFile.path,ref),
      schema:location(file.path,slug)});
  }
  return result;
}
