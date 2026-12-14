import type { GraphEdge } from "./types.js";

// Keep ordinary Atlas edge IDs stable and escape separators inside identifiers.
export function edgeKey({ from, type, to, label }: Pick<GraphEdge, "from" | "type" | "to" | "label">) {
  return [from, type, to, label ?? ""].map(part => part.replace(/[\\|]/g, "\\$&")).join("|");
}
