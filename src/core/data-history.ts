import type { GraphNode } from "./types.js";
import type { CatalogIndex, Item } from "./impact.js";

export type Phase = "up" | "down";
export interface MigrationOperation {
  phase: Phase;
  line: number;
  action: "create" | "alter" | "drop" | "truncate" | "insert" | "update" | "delete" | "unknown";
  change?: "add" | "rename";
  kind?: "table" | "column" | "index" | "constraint" | "view" | "materialized_view" | "schema" | "database";
  table?: string;
  name?: string;
  columns?: string[];
  skipConflict?: true;
}
export interface MigrationFacts {
  operations: MigrationOperation[];
  rollback: "detected" | "empty" | "unknown" | "missing";
}
export interface ClickHouseFacts {
  engine?: string;
  partitionBy?: string;
  orderBy?: string;
  primaryKey?: string;
  ttl?: string;
  sources?: string[];
  target?: string;
}

// Rebuild the offline projection explicitly. Keep SQL, defaults and driver options out.
export function migrationFacts(n: GraphNode): MigrationFacts | undefined {
  if (n.type !== "migration") return;
  const m = n.metadata ?? {};
  const operations: MigrationOperation[] = Array.isArray(m.operations) ? m.operations.map(
    ({ phase, line, action, change, kind, table, name, columns, skipConflict }: MigrationOperation) =>
      ({ phase, line, action, change, kind, table, name, columns, skipConflict })) : [];
  const rollback = m.rollback;
  return { operations, rollback: rollback === "detected" || rollback === "empty" || rollback === "missing" ? rollback : "unknown" };
}

export function clickHouseFacts(n: GraphNode): ClickHouseFacts | undefined {
  if (n.framework !== "clickhouse" || (n.type !== "table" && n.type !== "materialized_view")) return;
  const m = n.metadata ?? {};
  const text = (v: unknown) => typeof v === "string" && v ? v : undefined;
  return { engine: text(m.engine), partitionBy: text(m.partitionBy), orderBy: text(m.orderBy),
    primaryKey: text(m.primaryKey), ttl: text(m.ttl), target: text(m.target),
    sources: Array.isArray(m.sources) ? m.sources.filter((s): s is string => typeof s === "string") : undefined };
}

export function removed(op: MigrationOperation) {
  return op.action === "drop" || op.action === "truncate" || op.action === "delete";
}

export function historyTable(catalog: CatalogIndex, owner: Item, name: string) {
  const item = catalog.nodes.get(historyTableId(owner.project,name));
  if (item?.type === "table" && item.project === owner.project) return item;
}

export function historyTableId(project: string | undefined, name: string) {
  return (project ? project + "::" : "") + "table:" + name.replace(/^public\./, "");
}
