import type { ClickHouseFacts, MigrationOperation, Phase } from "../core/data-history.js";

export type Statement = { sql?: string; operation: MigrationOperation };
export interface Script { statements: Statement[]; down: boolean; unknownDown?: boolean }

export function identifier(value?: string) {
  if (value && /^(?:[\w-]+|"[\w-]+"|`[\w-]+`)(?:\.(?:[\w-]+|"[\w-]+"|`[\w-]+`))*$/.test(value)) {
    return value.replace(/["`]/g, "");
  }
}

function operation(sql: string, phase: Phase, line: number): MigrationOperation {
  const result = { phase, line };
  const table = sql.replace(/^TRUNCATE\s+(?!TABLE\b)/i,"TRUNCATE TABLE ").match(/^(CREATE|ALTER|DROP|TRUNCATE)\s+TABLE\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?(?:ONLY\s+)?([^\s(,]+)([\s\S]*)/i);
  if (table) {
    const name = identifier(table[2]);
    const action = table[1].toLowerCase() as MigrationOperation["action"];
    const change = table[3].trim().match(/^(ADD|DROP|RENAME|ALTER|MODIFY)\s+(?:(COLUMN|CONSTRAINT|INDEX)\s+)?(?:IF\s+(?:NOT\s+)?EXISTS\s+)?([^\s(,]+)/i);
    if (action === "alter" && change && !/^(?:primary|foreign|unique|check|to)$/i.test(change[3])) {
      const changeType = change[1].toLowerCase();
      return { ...result, table: name, name: identifier(change[3]), action: changeType === "drop" ? "drop" : "alter",
        change: changeType === "add" || changeType === "rename" ? changeType : undefined,
        kind: (change[2]?.toLowerCase() ?? "column") as MigrationOperation["kind"] };
    }
    const body = table[3].trim();
    const columns = action === "create" && body.startsWith("(") ? splitTopLevel(body.slice(1,matchingParen(body,0)))
      .map(c => identifier(c.trim().split(/\s/)[0])).filter((n): n is string => !!n && !/^(?:primary|foreign|constraint|unique|check)$/i.test(n)) : undefined;
    return { ...result, action, kind: "table", table: name, columns };
  }
  const index = sql.match(/^(CREATE|DROP)\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+(?:NOT\s+)?EXISTS\s+)?([^\s(,]+)(?:\s+ON\s+([^\s(]+)\s*\(([^)]*)\))?/i);
  if (index) return { ...result, kind: "index", action: /^drop$/i.test(index[1]) ? "drop" : "create",
    name: identifier(index[2]), table: identifier(index[3]), columns: index[4]?.split(",").flatMap(n => identifier(n.trim()) ?? []) };
  const object = sql.match(/^(CREATE|DROP|ALTER)\s+(MATERIALIZED\s+VIEW|VIEW|SCHEMA|DATABASE)\s+(?:IF\s+(?:NOT\s+)?EXISTS\s+)?([^\s(,]+)/i);
  if (object) return { ...result, action: object[1].toLowerCase() as MigrationOperation["action"],
    kind: object[2].toLowerCase().replace(/\s+/,"_") as MigrationOperation["kind"], name: identifier(object[3]) };
  const data = sql.match(/^(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+([^\s(]+)/i);
  if (data && /^insert/i.test(data[1])) {
    const insert: MigrationOperation={...result,action:"insert",kind:"table",table:identifier(data[2])};
    const tail=sql.slice(data[0].length).trimStart();
    const end=tail.startsWith("(") ? matchingParen(tail,0) : -1;
    if (end<0) return insert;
    const columns=tail.slice(1,end).split(",").map(c=>identifier(c.trim()));
    if (columns.every((c): c is string=>!!c)) insert.columns=columns;
    // Inspect only the clause following complete value tuples. Don't retain values.
    const rest=tail.slice(end+1);
    const values=/^\s*VALUES\s*(?=\()/i.exec(rest);
    if (!values) return insert;
    let pos=values[0].length;
    while (rest[pos]==="(") {
      const close=matchingParen(rest,pos);
      if (close<0) break;
      const suffix=rest.slice(close+1).trimStart();
      if (/^ON\s+CONFLICT(?:\s*\([^()]*\))?\s+DO\s+NOTHING\s*$/i.test(suffix)) insert.skipConflict=true;
      if (!suffix.startsWith(",")) break;
      pos=rest.length-suffix.slice(1).trimStart().length;
    }
    return insert;
  }
  if (data) return { ...result, action: data[1].split(/\s/)[0].toLowerCase() as MigrationOperation["action"],
    kind: "table", table: identifier(data[2]) };
  return { ...result, action: "unknown" };
}

// Tokenize once so comments, quoted semicolons and PostgreSQL function bodies
// cannot introduce extra operations or change the migration direction.
export function readSql(content: string, initial: Phase = "up", line = 1, markers = true): Script {
  const script: Script = { statements: [], down: initial === "down" };
  let phase = initial, sql = "", first = line;
  const flush = () => {
    const text = sql.trim();
    sql = "";
    if (!text) return;
    const alter = text.match(/^(ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?\S+\s+)([\s\S]*)/i);
    const multiple = alter ?? text.match(/^(DROP\s+(?:TABLE|INDEX|VIEW|MATERIALIZED\s+VIEW)\s+(?:IF\s+EXISTS\s+)?|TRUNCATE\s+(?:TABLE\s+)?)([\s\S]*)/i);
    const parts = multiple ? splitTopLevel(multiple[2]).map(part => multiple[1] + part.trim()) : [text];
    for (const part of parts) script.statements.push({ sql: part, operation: operation(part, phase, first) });
  };
  const tokens = /--[^\n]*|\/\*[\s\S]*?\*\/|(?:\$\$|\$[A-Za-z_]\w*\$)|'(?:''|\\.|[^'\\])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|;|\s+|[^\s'"`$;/-]+|./g;
  for (let token; (token = tokens.exec(content));) {
    let chunk = token[0];
    if (chunk.startsWith("$") && chunk.length > 1) {
      const end = content.indexOf(chunk, tokens.lastIndex);
      tokens.lastIndex = end === -1 ? content.length : end + chunk.length;
      chunk = content.slice(token.index, tokens.lastIndex);
    }
    if (chunk.startsWith("--") || chunk.startsWith("/*")) {
      const marker = markers && chunk.match(/^--\s*(?:\+(?:goose|migrate)\s+|migrate:\s*|\+?atlas:\s*)?(up|down)\s*$/i);
      if (marker) {
        flush();
        phase = marker[1].toLowerCase() === "down" ? "down" : "up";
        if (phase === "down") script.down = true;
      }
      if (sql) sql += " ";
    } else if (chunk === ";") flush();
    else if (sql || chunk.trim()) {
      if (!sql) first = line;
      sql += chunk;
    }
    line += chunk.match(/\n/g)?.length ?? 0;
  }
  flush();
  return script;
}

export function clickHouseMetadata(tail: string, view = false): ClickHouseFacts {
  const clean = tail.replace(/'(?:''|\\.|[^'\\])*'/g, "'…'").replace(/\s+/g, " ").trim();
  const select = clean.search(/\bAS\s+(?:SELECT|WITH|\()/i);
  const definition = select < 0 ? clean : clean.slice(0, select).trim();
  const engine = definition.match(/\bENGINE\s*=\s*(\w+)(?:\s*(\(\s*\)))?/i);
  const facts: ClickHouseFacts = {};
  if (engine) facts.engine = engine[1] + (engine[2] ? "()" : "");
  const clauses = [...definition.matchAll(/\b(PARTITION BY|ORDER BY|PRIMARY KEY|SAMPLE BY|TTL|SETTINGS|POPULATE|COMMENT)\b/gi)];
  const fields = { "PARTITION BY": "partitionBy", "ORDER BY": "orderBy", "PRIMARY KEY": "primaryKey", TTL: "ttl" } as const;
  for (const [i, part] of clauses.entries()) {
    const key = fields[part[1].toUpperCase() as keyof typeof fields];
    const value = definition.slice(part.index! + part[0].length, clauses[i+1]?.index).trim();
    if (key && value && !/[{}]/.test(value)) facts[key] = value;
  }
  if (view) {
    facts.target = identifier(definition.match(/^TO\s+([^\s(]+)/i)?.[1] ??
      definition.match(/^ON CLUSTER \S+ TO\s+([^\s(]+)/i)?.[1]);
    const query = select < 0 ? "" : clean.slice(select);
    const sources = [...query.matchAll(/\b(?:FROM|JOIN)\s+([^\s(),]+)(?=\s|$|\))/gi)];
    facts.sources = [...new Set(sources.flatMap(m => identifier(m[1]) ?? []))];
  }
  return facts;
}

export function splitTopLevel(content: string): string[] {
  const out: string[] = []; let start = 0, depth = 0, quote = "";
  for (let index = 0; index < content.length; index += 1) {
    const char = content[index];
    if (quote) { if (char === quote && content[index - 1] !== "\\") quote = ""; continue; }
    if (["'", '"', "`"].includes(char)) { quote = char; continue; }
    if (char === "(") depth += 1; else if (char === ")") depth -= 1;
    else if (char === "," && depth === 0) { out.push(content.slice(start, index)); start = index + 1; }
  }
  out.push(content.slice(start)); return out.filter((item) => item.trim());
}

export function matchingParen(content: string, open: number): number {
  let depth = 0, quote = "";
  for (let index = open; index < content.length; index += 1) {
    const char = content[index];
    if (quote) { if (char === quote && content[index - 1] !== "\\") quote = ""; continue; }
    if (["'", '"', "`"].includes(char)) { quote = char; continue; }
    if (char === "(") depth += 1; else if (char === ")" && --depth === 0) return index;
  }
  return -1;
}
