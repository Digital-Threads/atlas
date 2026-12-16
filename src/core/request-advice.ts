import type { FlowStep } from "./request-flow.js";

export type RequestAdvice = {
  kind:"ambiguous"|"contract"|"repeatedRead"|"remoteFanout"|"writeAndPublish";
  steps:number[];
};

// Findings describe distinct sites in this traversal, never execution counts.
// Keep the original step indices so each observation can be checked in context.
export function requestAdvice(steps:FlowStep[]):RequestAdvice[] {
  const advice:RequestAdvice[]=[];
  const seen=new Set<string>(), reads=new Map<string,number[]>(), services=new Map<string,number>();
  const writes:number[]=[], publications:number[]=[], ambiguous:number[]=[], contracts:number[]=[];
  steps.forEach((s,i)=>{
    const site=s.evidence[0];
    if(!site || s.cycle || i<2)return;
    const key=JSON.stringify([site.file,site.lines[0],s.target,s.remote?.operation,s.operation]);
    if(seen.has(key))return;
    seen.add(key);
    if(s.remote?.status==="ambiguous")ambiguous.push(i);
    const factory=s.remote?.review?.factories;
    if(factory && Object.values(factory.servers).some(v=>v!==factory.client))contracts.push(i);
    if(s.remote?.status==="linked"){
      const service=[s.remote.destination,s.remote.applications?.to].join("/");
      if(!services.has(service))services.set(service,i);
    }
    if(s.kind==="write")writes.push(i);
    if(s.kind==="publish")publications.push(i);
    if(s.kind==="read"){
      const group=reads.get(s.target)??[];
      group.push(i);
      reads.set(s.target,group);
    }
  });
  if(ambiguous.length)advice.push({kind:"ambiguous",steps:ambiguous});
  if(contracts.length)advice.push({kind:"contract",steps:contracts});
  if(writes.length && publications.length)advice.push({kind:"writeAndPublish",steps:[writes[0],publications[0]]});
  for(const ids of reads.values())if(ids.length>1)advice.push({kind:"repeatedRead",steps:ids});
  if(services.size>=3)advice.push({kind:"remoteFanout",steps:[...services.values()]});
  return advice;
}
