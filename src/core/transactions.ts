import type {FlowStep,RequestIndex} from "./request-flow.js";

export type TransactionExit={kind:"commit"|"rollback"|"return"|"throw";line:number;caught?:boolean};
export type TransactionScope={
  name:string;kind:"callback"|"explicit";offset:number;line:number;from:number;to:number;
  parameter?:string;arg?:number;exits:TransactionExit[];
};

export function requestTransactions(index:RequestIndex,steps:FlowStep[]) {
  const result=new Map<string,{owner:string;scope:TransactionScope;wrapper?:string;boundary?:TransactionScope}>();
  for(const step of steps) {
    if(step.actionIndex===undefined) continue;
    const owner=step.evidence[0].owner;
    const method=index.methods[owner];
    const action=method?.actions[step.actionIndex];
    if(!action) continue;
    for(const scope of method.transactions ?? []) {
      const {offset,startLine}=action.site;
      if(offset!==scope.offset && (offset<scope.from || offset>=scope.to ||
        (scope.kind==="explicit" && startLine>scope.exits[0].line))) continue;
      const marker=method.actions.find(a=>a.kind==="call" && a.site.offset===scope.offset);
      const target=marker && (!marker.gap || marker.gap.kind==="preview") && marker.target;
      const matches=target && scope.kind==="callback" ? index.methods[target]?.transactions?.filter(t=>
        t.kind==="explicit" && t.arg!==undefined && t.arg===scope.arg) : undefined;
      const boundary=matches?.length===1 ? matches[0] : undefined;
      result.set(JSON.stringify([owner,scope.offset]),{owner,scope,wrapper:boundary && marker?.target,boundary});
    }
  }
  return [...result.values()];
}
