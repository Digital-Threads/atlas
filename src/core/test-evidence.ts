import type { GraphEdge } from "./types.js";

export type TestSite = { basis:"import"|"declaration"|"call"|"unknown"; line?:number };
export type TestEvidence = TestSite & { targetId:string; edgeId:string };

export function testSites(edge:GraphEdge): TestSite[] | undefined {
  if (edge.type!=="tests") return;
  const sites=edge.metadata?.testSites as TestSite[] | undefined;
  // Old snapshots record an association without reliable call or line evidence.
  return sites?.length ? sites : [{basis:"unknown"}];
}

export function describeTest(site:TestSite,target:string) {
  return [site.basis,site.line && "L"+site.line,target].filter(Boolean).join(" · ");
}
