import assert from "node:assert/strict";
import test from "node:test";
import {setTimeout as delay} from "node:timers/promises";
import {tsImport} from "tsx/esm/api";

const {ProjectAdapter}=await tsImport("../src/adapters/project-adapter.ts",import.meta.url);

test("UX06 · a shared object keeps its origin when parallel reads finish in reverse order",async()=>{
  const sources=[
    ["a/.env.example",".env","SERVICE_PORT="],
    ["b/.env.example",".env","SERVICE_PORT=8000"],
    ["a/0001.sql",".sql","CREATE TABLE notes (id int);"],
    ["b/0001.sql",".sql","\nCREATE TABLE notes (id int);"],
    [".github/workflows/common.yml",".yml","name: Shared build\non: workflow_call\njobs: {}"],
    [".github/workflows/main.yml",".yml","jobs:\n  build:\n    uses: ./.github/workflows/common.yml"],
  ];
  const files=sources.map(([path,extension],i)=>({path,extension,i}));
  async function scan(slow, input=files) {
    return new ProjectAdapter().scan({
      files:input,projectRoot:"sample",detectedStacks:[],
      readFile:async file=>{
        if(file.i%2===slow)await delay(8);
        return sources[file.i][2];
      },
    });
  }
  const a=await scan(0),b=await scan(1);
  const find=(report,id)=>report.nodes.find(n=>n.id===id);
  for(const id of ["environment_variable:SERVICE_PORT","table:notes","column:notes.id"]){
    assert.ok(find(a,id)?.file,id);
    assert.equal(find(a,id).file,find(b,id)?.file,id);
  }
  assert.deepEqual(a,b);
  assert.deepEqual(a,await scan(1,[...files].reverse()));
  const workflow=a.nodes.find(n=>n.type==="workflow" && n.file===".github/workflows/common.yml");
  assert.equal(workflow.label,"Shared build");
  assert.equal(workflow.metadata.reusable,true);
  assert.equal(a.edges.filter(e=>e.type==="declares" && e.to==="environment_variable:SERVICE_PORT").length,2);
  assert.equal(a.edges.filter(e=>e.type==="uses" && e.to===workflow.id).length,1);
});
