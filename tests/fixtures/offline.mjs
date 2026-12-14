import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import assert from "node:assert/strict";

// Parse the actual serialized projections without executing any viewer code.
async function script(output,file,prefix,suffix) {
  const data=await readFile(resolve(output,"viewer",file),"utf8");
  assert.ok(data.startsWith(prefix) && data.endsWith(suffix),file);
  return JSON.parse(data.slice(prefix.length,-suffix.length));
}
export const readCatalog=async output=>JSON.parse(await script(output,"catalog-data.js","window.__ATLAS_CATALOG__=JSON.parse(",");\n"));
export const readFlow=output=>script(output,"flow-data.js","window.__ATLAS_FLOW__=",";\n");
export const readMethods=output=>script(output,"method-data.js","window.__ATLAS_METHODS__=",";\n");
export const readProjectMethods=(output,file)=>script(output,file,"document.currentScript.atlasMethods=",";\n");
