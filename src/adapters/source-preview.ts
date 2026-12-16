import { Node, SyntaxKind } from "ts-morph";

export function sourcePreview(node:Node): string {
  let source = node.getText();
  // Preserve line offsets for highlighting. Mask inline credentials and GraphQL variables
  // in class previews as well as method previews, before truncating either one.
  if (/variables|token|password|secret|authorization|api[_-]?key/i.test(source)) {
    const start = node.getStart();
    let last = 0;
    const parts: string[] = [];
    for (const property of node.getDescendantsOfKind(SyntaxKind.PropertyAssignment)) {
      const key = property.getName().replace(/^['"]|['"]$/g,"");
      const value = property.getInitializer();
      if (!value || !/^(?:variables|(?:access|refresh|auth)?[_-]?token|password|secret|authorization|api[_-]?key)$/i.test(key)) continue;
      const offset=value.getStart()-start;
      if (offset<last) continue;
      parts.push(source.slice(last,offset), "/* … */", value.getText().replace(/[^\n]/g,""));
      last=value.getEnd()-start;
    }
    if (last) source=parts.join("")+source.slice(last);
  }
  // Keep line numbers stable when removing URL credentials and query values.
  source=source.replace(/(https?:\/\/)[^/\s'"@]+@/gi,"$1…@")
    .replace(/([?&](?:[\w.-]+)=)[^&\s'"\x60#\x24{}]+/g,"$1…");
  // Class summaries repeat method bodies. Keep those short, but retain
  // conditions and writes near the end of long callable implementations.
  const limit=Node.isClassDeclaration(node) ? 4000 : 32768;
  return source.length > limit ? source.slice(0,limit)+"\n..." : source;
}
