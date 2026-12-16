import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { combined } from "./combined.mjs";

// Keep the contract repository free of TS handlers. The other five roots have
// identically named, non-route methods with distinct source markers.
export async function largeWorkspace(size=500) {
  const fixture=await combined();
  const services=fixture.manifest.projects.map(p=>p.id).filter(id=>id!=="contract");
  for (const id of services) {
    await mkdir(resolve(fixture.dir,id,"src"),{recursive:true});
    const body='    return "'+"x".repeat(1200)+'";';
    const methods=Array.from({length:size},(_,i)=>
      `inspect${i}() { // source-${id}-${i}\n${body}\n  }`);
    await writeFile(resolve(fixture.dir,id,"src/preview.ts"),
      'import { Injectable } from "@nestjs/common";\n@Injectable()\nexport class SnapshotService {\n'+methods.join("\n")+'\n}\n');
  }
  return {...fixture,services};
}

// Optional scanner load. Each method has two distinct local calls, giving
// the resolver real ASTs and call sites instead of padding the output JSON.
export async function addServiceLoad(dir,services) {
  for(const service of services)for(let i=0;i<75;i++){
    const methods=Array.from({length:100},(_,j)=>
      "total"+j+"() { return this.amount("+j+") + this.fee("+j+"); }").join("\n");
    await writeFile(resolve(dir,service,"src/invoices-"+i+".ts"),
      'import { Injectable } from "@nestjs/common";\n@Injectable()\nexport class Invoices'+i+
      'Service {\namount(n:number) {return n*100;}\nfee(n:number) {return n*5;}\n'+methods+'\n}\n');
  }
}
