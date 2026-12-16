import type {WorkspaceSnapshot,WorkspaceLink} from "./types.js";

function state(link:WorkspaceLink) {
  return {status:link.status,reason:link.reason,operation:link.operation,protocol:link.protocol,
    destination:link.destination,handler:link.handler,entry:link.entry,group:link.channel?.group,
    candidates:link.candidates,server:link.server,addressConflict:link.addressConflict};
}

// Compare the same graph edge. One producer may have multiple subscriptions
// at the same site, and a change of receiver is itself worth reporting.
export function compareWorkspaceLinks(before:WorkspaceSnapshot,after:WorkspaceSnapshot) {
  const previous=new Map(before.links.map(l=>[l.id,l]));
  const current=new Map(after.links.map(l=>[l.id,l]));
  const ids=new Set([...previous.keys(),...current.keys()]);
  const changes=[];
  for(const id of [...ids].sort()) {
    const a=previous.get(id), b=current.get(id);
    const from=a && state(a), to=b && state(b);
    if(JSON.stringify(from)===JSON.stringify(to)) continue;
    const link=b ?? a!;
    changes.push({id,caller:link.caller,client:link.client,file:link.site.file,line:link.site.startLine,from,to});
  }
  const summary=(s:WorkspaceSnapshot)=>({id:s.id,environment:s.environment,total:s.links.length,
    linked:s.links.filter(l=>l.status==="linked").length,external:s.links.filter(l=>l.status==="external").length});
  return {before:summary(before),after:summary(after),unchanged:ids.size-changes.length,changes};
}
