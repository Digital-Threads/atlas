import { AsyncLocalStorage } from "node:async_hooks";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { ArchitectureGraph, GraphEdge } from "../core/types.js";
import { RuntimeTracer, type RuntimeSpan } from "./tracer.js";

export interface NestTraceOptions {
  /** Singleton controller and provider instances from this test application. */
  instances:object[];
  output?:string;
  project?:string;
  application?:string;
  traceFile?:string;
  context?:"test";
}
type Context={
  getType():string;
  getHandler():unknown;
  switchToHttp():{getRequest():{method?:string;route?:{path?:string};baseUrl?:string}};
};
type Scope={entry:GraphEdge; span?:RuntimeSpan; current?:string};
const active=new WeakSet<object>();

// Keep Nest's decorator metadata on the replacement method. Only own instance
// properties are installed, so other apps sharing the prototype stay untouched.
function copyMetadata(original:object,replacement:object) {
  const api=Reflect as typeof Reflect & {
    getOwnMetadataKeys?(target:object):unknown[];
    getOwnMetadata(k:unknown,target:object):unknown;
    defineMetadata(k:unknown,value:unknown,target:object):void;
  };
  for (const key of api.getOwnMetadataKeys?.(original) ?? []) {
    api.defineMetadata(key,api.getOwnMetadata(key,original),replacement);
  }
}

export async function attachNestRuntime(app:{useGlobalInterceptors(...items:object[]):unknown},options:NestTraceOptions) {
  const dir=resolve(options.output ?? ".atlas");
  const graph:ArchitectureGraph=JSON.parse(await readFile(resolve(dir,"graph.json"),"utf8"));
  const revision=graph.workspace?.revision;
  if (graph.workspace && !graph.workspace.projects.some(p=>p.id===options.project && p.available)) {
    throw new Error("Specify the exact project ID for this workspace.");
  }
  const snapshot=revision ?? graph.project.createdAt;
  const tracer=new RuntimeTracer({outputPath:options.traceFile ?? resolve(dir,"runtime.jsonl")});
  const scope=new AsyncLocalStorage<Scope|undefined>();
  const methods=new Map<string,Map<string,string|null>>();
  const routes=new Map<string,string>();
  for (const node of graph.nodes) {
    if (graph.workspace && node.metadata?.projectId!==options.project) continue;
    const meta=node.metadata;
    if (node.type==="route" && meta?.httpMethod && typeof meta.path==="string") {
      const application=meta.app as {bindingName?:string;localName?:string;name?:string;prefixUnknown?:boolean}|undefined;
      if (application?.prefixUnknown || meta.unknownConstraint) continue;
      if (options.application && (application?.bindingName ?? application?.localName ?? application?.name)!==options.application) continue;
      routes.set(node.id,meta.httpMethod+" "+meta.path);
    }
    if (node.type!=="method" || typeof meta?.class!=="string" || typeof meta.method!=="string") continue;
    const targets=methods.get(meta.class) ?? new Map<string,string|null>();
    targets.set(meta.method,targets.has(meta.method) ? null : node.id);
    methods.set(meta.class,targets);
  }
  const entries=new Map<string,GraphEdge|null>();
  const calls=new Map<string,GraphEdge|null>();
  const edgeKey=(a:string,b:string)=>JSON.stringify([a,b]);
  for(const edge of graph.edges) {
    if (edge.source==="runtime") continue;
    if (edge.type==="handles" && routes.has(edge.from)) {
      const key=edgeKey(routes.get(edge.from)!,edge.to);
      entries.set(key,entries.has(key) ? null : edge);
    }
    if (edge.type==="calls") {
      const key=edgeKey(edge.from,edge.to);
      calls.set(key,calls.has(key) ? null : edge);
    }
  }
  const handlers=new WeakMap<object,string>();
  const installed=new Set<string>();
  const restore:(()=>void)[]=[];
  let closed=false;
  const detach=()=>{
    closed=true;
    for (const reset of restore.reverse()) reset();
    scope.disable();
  };
  try {
    const names=new Set<string>();
    for (const instance of options.instances) {
      const name=instance.constructor.name;
      if (active.has(instance) || names.has(name)) throw new Error("Already traced or duplicate instance: "+name);
      names.add(name);
      const targets=methods.get(name);
      if (!targets) throw new Error("No unique methods in this report for "+name);
      active.add(instance);
      restore.push(()=>active.delete(instance));
      for(const [key,id] of targets) {
        if (!id || key==="constructor") continue;
        const own=Object.getOwnPropertyDescriptor(instance,key);
        const descriptor=own ?? Object.getOwnPropertyDescriptor(Object.getPrototypeOf(instance),key);
        if (typeof descriptor?.value!=="function" || own?.configurable===false) continue;
        const proxy=new Proxy(descriptor.value,{
          apply(original,self,args) {
            const parent=scope.getStore();
            const invoke=()=>Reflect.apply(original,self,args);
            if (!parent || closed) return invoke();
            const entry=parent.entry;
            let span:RuntimeSpan|undefined;
            if (!parent.current && entry.to===id) {
              span=tracer.startTrace(snapshot,{from:entry.from,to:id,type:"handles",label:entry.label,workspaceRevision:revision,
                metadata:options.context ? {atlasContext:options.context} : undefined});
            } else if (parent.current && parent.span) {
              const call=calls.get(edgeKey(parent.current,id));
              if (call) span=parent.span.child({type:"calls",to:id,label:call.label});
            }
            return scope.run(span ? {entry,span,current:id} : undefined,invoke);
          },
        });
        copyMetadata(descriptor.value,proxy);
        handlers.set(proxy,id);
        installed.add(id);
        Object.defineProperty(instance,key,{...descriptor,value:proxy,configurable:true});
        restore.push(()=>{
          if (Object.getOwnPropertyDescriptor(instance,key)?.value!==proxy) return;
          if (own) Object.defineProperty(instance,key,own);
          else Reflect.deleteProperty(instance,key);
        });
      }
    }
    if (![...entries.values()].some(entry=>entry && installed.has(entry.to))) {
      throw new Error("No matching HTTP handler. Include a singleton controller from the scanned project and check the application name.");
    }
    app.useGlobalInterceptors({
      intercept(context:Context,next:{handle():unknown}) {
        if (closed || context.getType()!=="http") return next.handle();
        const handler=handlers.get(context.getHandler() as object);
        const request=context.switchToHttp().getRequest();
        const path=request.route?.path;
        if (!handler || typeof path!=="string" || !request.method) return next.handle();
        const route=request.method.toUpperCase()+" "+((request.baseUrl ?? "")+path);
        const entry=entries.get(edgeKey(route,handler));
        // A rejected guard or validation pipe must not count as method entry.
        return scope.run(entry ? {entry} : undefined,()=>next.handle());
      },
    });
  } catch (error) {
    detach();
    throw error;
  }
  return {
    flush:()=>tracer.flush(),
    async close() {
      if (!closed) detach();
      await tracer.flush();
    },
  };
}
