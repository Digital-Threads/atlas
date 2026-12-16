import { resolve } from "node:path";
import { RuntimeTracer,mergeRuntimeTrace } from "../../dist/index.js";
import { scanSource } from "./scan-source.mjs";

// Exercise real branching in the same method bodies that Atlas scans.
// Only the Nest annotations are added for the static fixture.
class CheckoutController {
  submit(available,span) {
    if (!available) return this.decline(span);
    return this.save(span);
  }
  save(parent) {
    const span=parent.child({type:"calls",to:"method:CheckoutController.save"});
    return this.receipt(span);
  }
  receipt(parent) {
    parent.child({type:"calls",to:"method:CheckoutController.receipt"});
    return "saved";
  }
  decline(parent) {
    parent.child({type:"calls",to:"method:CheckoutController.decline"});
    return "unavailable";
  }
}

export async function tracedProject(inputs=[true,true]) {
  const source=CheckoutController.toString().replace("submit(","@Post() submit(");
  const {graph,outputPath}=await scanSource({"src/main.ts":`
    import {Controller,Post,Module} from "@nestjs/common";
    @Controller("checkout") ${source}
    @Module({controllers:[CheckoutController]}) export class ShopModule {}
  `});
  const tracer=new RuntimeTracer({outputPath:resolve(outputPath,"runtime.jsonl"),flushIntervalMs:60000});
  const handler=new CheckoutController();
  const results=inputs.map(available=>handler.submit(available,tracer.startTrace(graph.project.createdAt,
    {from:"route:POST:/checkout",type:"handles",to:"method:CheckoutController.submit"})));
  await tracer.flush();
  const merged=await mergeRuntimeTrace(graph.project.root,outputPath);
  return {graph,outputPath,results,merged};
}
