// Portable copy of the real site, using the same React components and data.
// Relative links allow navigation from file:// without a Next.js process.
import { build } from "esbuild";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const out=resolve("outputs/offline");
const dest=resolve(out,"demo");
await mkdir(dest,{recursive:true});
const examples=await readFile("public/demo/examples.json","utf8");
for(const name of ["index.html","flow.html","system.html","theme.css","theme.local.css","flow.css",
  "flow.js","flow-data.js","method-data.js","catalog-data.js","THIRD-PARTY.txt"]){
  await copyFile(resolve("public/demo",name),resolve(dest,name));
}
await copyFile("public/favicon.svg",resolve(out,"favicon.svg"));
await writeFile(resolve(out,"site.css"),(await readFile("app/globals.css","utf8"))
  .replace("../assets/viewer/theme.css","./demo/theme.css").replace("url(/favicon.svg)","url(./favicon.svg)"));
await build({
  stdin:{loader:"tsx",resolveDir:process.cwd(),contents:
    'import {createRoot} from "react-dom/client";import {Site} from "./app/site";'+
    'createRoot(document.getElementById("app")).render(<Site examples={'+examples+'}/>);'},
  outfile:resolve(out,"site.js"),bundle:true,minify:true,jsx:"automatic",legalComments:"inline",
  define:{"process.env.NODE_ENV":'"production"'},target:"es2022",
});
await writeFile(resolve(out,"index.html"),`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'">
<title>Atlas · Interactive NestJS example</title>
<link rel="icon" href="./favicon.svg">
<link rel="stylesheet" href="./site.css">
<script defer src="./site.js"></script>
</head>
<body><div id="app"><noscript>Open this file in a browser with JavaScript enabled.</noscript></div></body>
</html>\n`);
