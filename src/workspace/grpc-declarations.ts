import { lstat, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { ts } from "ts-morph";
import type { GrpcConstant } from "../core/types.js";
import { ignoredDirectory, readIgnore } from "../scanner/file-scanner.js";
import type { Excluded } from "../scanner/exclusions.js";

// A named, ignored generator output can supply service names only. Never add its
// contents to the ordinary scanner, source excerpts or the file manifest.
export async function readGrpcDeclarations(root:string, paths:string[], excluded:Excluded) {
  const ignored=await readIgnore(root);
  const result:GrpcConstant[]=[];
  for (const file of [...new Set(paths)].sort()) {
    if (!/^(?:[\w@-][\w@.-]*\/)*[\w@-][\w@.-]*\.ts$/.test(file) ||
        !ignored.ignores(file) || excluded(file)) throw new Error("Invalid declaration path");
    const parts=file.split("/");
    let path=root;
    for (const [i,part] of parts.entries()) {
      if (ignoredDirectory(part.toLowerCase())) throw new Error("Excluded directory");
      path=resolve(path,part);
      const stat=await lstat(path);
      if (i<parts.length-1 ? !stat.isDirectory() : !stat.isFile() || stat.size>1024*1024) {
        throw new Error("Expected a local TypeScript file");
      }
    }
    const source=ts.createSourceFile(file,await readFile(path,"utf8"),ts.ScriptTarget.Latest);
    const names=new Set<string>();
    for (const statement of source.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const item of statement.declarationList.declarations) {
        if (!ts.isIdentifier(item.name) || !/^[A-Z][A-Z0-9_]*_SERVICE_NAME$/.test(item.name.text)) continue;
        const name=item.name.text;
        if (names.has(name)) throw new Error("Ambiguous service name");
        names.add(name);
        if (!(statement.declarationList.flags & ts.NodeFlags.Const) ||
            !statement.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword) ||
            !item.initializer || !ts.isStringLiteral(item.initializer) ||
            !/^[A-Za-z_][A-Za-z0-9_]*$/.test(item.initializer.text)) continue;
        result.push({file,name,service:item.initializer.text,startLine:source.getLineAndCharacterOfPosition(item.getStart(source)).line+1});
      }
    }
    if (!result.some(c=>c.file===file)) throw new Error("No literal gRPC service names");
  }
  return result;
}
