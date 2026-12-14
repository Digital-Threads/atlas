// Stable source text and identifiers keep cold, warm and edited scans comparable.
export function scaleSources() {
  const files = {
    "tsconfig.json": JSON.stringify({compilerOptions:{experimentalDecorators:true,moduleResolution:"node"}}),
    "src/app.module.ts": 'import {Module} from "@nestjs/common"; @Module({}) export class AppModule {}',
  };
  for (let i=0; i<100; i++) {
    const routes = Array.from({length:10},(_,j)=>'@Get("r'+j+'") route'+j+'() { return '+j+'; }').join("\n");
    files["src/controller-"+i+".ts"] = 'import {Controller,Get} from "@nestjs/common"; @Controller("c'+i+'") export class Controller'+i+' {\n'+routes+'\n}';
  }
  for (let i=0; i<300; i++) files["src/service-"+i+".ts"] =
    'import {Injectable} from "@nestjs/common"; @Injectable() export class Service'+i+'Service { first(){} second(){} }';
  for (let i=0; i<599; i++) files["src/file-"+i+".ts"] = "export const value"+i+" = "+i+";";
  return files;
}

export function denseGraph() {
  const labels = Array.from({length:5000},(_,i)=>"Service "+i);
  const links = [];
  for(let i=1;i<labels.length;i++) links.push([Math.floor((i-1)/5),i,"calls"]);
  for(let i=0;i<=5000;i++) links.push([i%5000,250+(i*3)%4750,"uses"]);
  return {labels,links};
}
