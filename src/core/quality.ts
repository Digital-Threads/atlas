import type { CatalogIndex, Item } from "./impact.js";

export interface Finding {
  risk: Item;
  target?: Item;
  source?: Item;
  rule: string;
}

const levels = ["critical", "high", "medium", "low"];
const priority = (risk: Item) => {
  const position = levels.indexOf(risk.severity ?? "");
  return position < 0 ? levels.length : position;
};

// An unresolved or ambiguous reference is still a finding, never a match by file.
export function qualityFindings(catalog: CatalogIndex): Finding[] {
  const findings: Finding[] = [];
  const proof = new Map<string, Finding>();
  for (const risk of catalog.nodes.values()) {
    if (risk.type !== "risk") continue;
    const refs = catalog.outgoing.get(risk.id)?.filter(edge => edge.type === "references") ?? [];
    const node = refs.length === 1 ? catalog.nodes.get(refs[0].to) : undefined;
    const target = node?.project === risk.project && node?.type !== "risk" ? node : undefined;
    const finding: Finding = { risk, target, rule: risk.risk?.rule ?? "unknown" };
    if (target?.type === "method") finding.source = target;
    if (target?.type === "route") {
      const handlers = catalog.outgoing.get(target.id)?.filter(e => e.type === "handles") ?? [];
      const method = handlers.length === 1 ? catalog.nodes.get(handlers[0].to) : undefined;
      if (method?.type === "method" && method.project === target.project) finding.source = method;
    }
    if (target && risk.risk?.edgeId) proof.set(risk.risk.edgeId, finding);
    findings.push(finding);
  }
  if (proof.size) for (const edge of catalog.edges) {
    const record = proof.get(edge.id);
    if (!record?.target) continue;
    const method = catalog.nodes.get(edge.from);
    if (method?.type === "method" && method.project === record.target.project &&
      method.file === record.risk.file && catalog.outgoing.get(record.target.id)?.some(e =>
        e.type === "has_method" && e.to === method.id)) record.source = method;
  }
  return findings.sort((a,b) => priority(a.risk) - priority(b.risk));
}

export function objectFindings(findings: Finding[], item: Item) {
  const direct: Finding[] = [];
  const nearby: Finding[] = [];
  for (const finding of findings) {
    const { target } = finding;
    if (!target || target.project !== item.project) continue;
    if (target.id === item.id) direct.push(finding);
    else if (item.file && target.file === item.file) nearby.push(finding);
  }
  return { direct, nearby };
}
