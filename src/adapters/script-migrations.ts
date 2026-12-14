import { ts } from "ts-morph";
import type { MigrationOperation, Phase } from "../core/data-history.js";
import { identifier, readSql, type Script } from "./sql-history.js";

const methods: Record<string, [MigrationOperation["action"], MigrationOperation["kind"]]> = {
  createTable: ["create","table"], dropTable: ["drop","table"], renameTable: ["alter","table"],
  addColumn: ["alter","column"], removeColumn: ["drop","column"], changeColumn: ["alter","column"], renameColumn: ["alter","column"],
  addIndex: ["create","index"], removeIndex: ["drop","index"], addConstraint: ["alter","constraint"], removeConstraint: ["drop","constraint"],
  bulkInsert: ["insert","table"], bulkDelete: ["delete","table"], bulkUpdate: ["update","table"],
};

function property(node: ts.Node | undefined, key: string) {
  if (node && ts.isObjectLiteralExpression(node)) {
    for (const p of node.properties) if (ts.isPropertyAssignment(p) && p.name.getText().replace(/['"]/g, "") === key) return p.initializer;
  }
}

// Inspect syntax only. Never import a migration or evaluate an expression.
export function readScript(path: string, content: string, migration: boolean): Script {
  const source = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true);
  const result: Script = { statements: [], down: false };
  const scopes: Map<string, string>[] = [];
  const lineOf = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  function literal(node?: ts.Node): string | undefined {
    if (!node) return;
    if (ts.isStringLiteralLike(node)) return node.text;
    if (ts.isIdentifier(node)) {
      for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(node.text)) return scopes[i].get(node.text);
    }
    if (ts.isTaggedTemplateExpression(node) && node.tag.getText() === "sql") return literal(node.template);
    if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map(span =>
      (literal(span.expression) ?? "{dynamic}") + span.literal.text).join("");
  }
  function visit(node: ts.Node, phase: Phase) {
    if (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)
        || ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const name = ts.isBinaryExpression(node) ? node.left.getText().split(".").at(-1) : node.name?.getText().replace(/['"]/g, "");
      if (name === "up" || name === "down") {
        phase = name;
        if (name === "down") result.down = true;
      }
    }
    const scoped = ts.isBlock(node) || ts.isSourceFile(node);
    if (scoped) scopes.push(new Map());
    if (ts.isVariableDeclaration(node) && ts.isVariableDeclarationList(node.parent) && node.parent.flags & ts.NodeFlags.Const) {
      const value = literal(node.initializer);
      if (value !== undefined) scopes.at(-1)!.set(node.name.getText(), value);
    }
    if (ts.isCallExpression(node)) {
      const expr = node.expression;
      const method = ts.isPropertyAccessExpression(expr) ? expr.name.text : ts.isIdentifier(expr) ? expr.text : "";
      const [first, second, third] = node.arguments;
      const line = lineOf(node);
      if (["query", "execute", "command", "raw", "$executeRawUnsafe"].includes(method)) {
        const arg = property(first, "query") ?? first;
        const text = literal(arg);
        if (text) {
          const start = ts.isIdentifier(arg) || ts.isStringLiteral(arg) ? line : lineOf(arg);
          const parts = readSql(text, phase, start, false).statements;
          for (const part of parts) {
            if (ts.isIdentifier(arg) || ts.isStringLiteral(arg)) part.operation.line = line;
            result.statements.push(part);
          }
        } else if (migration) result.statements.push({ operation: { phase, line, action: "unknown" } });
        return;
      }
      if (migration && Object.hasOwn(methods,method)) {
        const [action,kind] = methods[method];
        const schema = literal(property(first,"schema"));
        const tableName = literal(property(first,"tableName") ?? first);
        const table = identifier(tableName && schema ? schema + "." + tableName : tableName);
        const name = kind === "table" ? undefined : identifier(literal(second) ?? literal(property(second, "name") ?? property(third, "name")));
        const fields = property(second,"fields") ?? second;
        const columns = fields && ts.isArrayLiteralExpression(fields) ? fields.elements.flatMap(n => identifier(literal(n)) ?? [])
          : method === "createTable" && second && ts.isObjectLiteralExpression(second)
            ? second.properties.flatMap(p => identifier(p.name?.getText()) ?? []) : undefined;
        const change = method.startsWith("add") ? "add" : method.startsWith("rename") ? "rename" : undefined;
        result.statements.push({ operation: { phase, line, action, change, kind, table, name, columns } });
        return;
      }
      if (phase === "down") result.unknownDown = true;
    }
    if (phase === "down" && (ts.isThrowStatement(node) || ts.isBlock(node) && node.statements.length)) result.unknownDown = true;
    if (ts.isTaggedTemplateExpression(node) && node.tag.getText() === "sql") {
      result.statements.push(...readSql(literal(node) ?? "", phase, lineOf(node), false).statements);
      return;
    }
    // ClickHouse schema modules may export a DDL string without a driver call.
    if (!migration && (ts.isStringLiteralLike(node) || ts.isTemplateExpression(node))) {
      const text = literal(node);
      if (text && /^\s*(?:CREATE\s+(?:MATERIALIZED\s+VIEW|TABLE)|ALTER\s+TABLE)/i.test(text)) {
        result.statements.push(...readSql(text, phase, lineOf(node), false).statements);
      }
    }
    ts.forEachChild(node, child => visit(child, phase));
    if (scoped) scopes.pop();
  }
  visit(source, "up");
  return result;
}
