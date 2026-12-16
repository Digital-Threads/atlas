import assert from "node:assert/strict";
import test from "node:test";
import { tsImport } from "tsx/esm/api";

const { branchView, layout } = await tsImport("../viewer/scene.ts", import.meta.url);

test("UX09 · one node and long chains have finite positions in both orientations",()=>{
  for (const count of [1,40,250,333]) {
    const steps=Array.from({length:count},(_,i)=>({parent:i ? i-1 : undefined}));
    assert.equal(branchView(steps,count-1).visible.length,count);
    for(const across of [false,true]) {
      const {points,width,height,card}=layout(steps,across,1,206,268);
      assert.equal(points.length,count);
      assert.ok(points.every(p=>p.x>=0 && p.y>=0 && p.x+card.width<=width && p.y+card.height<=height));
      for(let i=1;i<count;i++)assert.ok(across ? points[i].x-points[i-1].x>card.width : points[i].y-points[i-1].y>card.height);
    }
  }
});

test("UX09 · the branch follows parent IDs across skipped siblings, repeated names and a cycle",()=>{
  const steps=[undefined,0,1,2,1,4,5,4,1].map(parent=>({parent,label:"Repeat.run"}));
  steps[6].cycle=true;
  assert.deepEqual(branchView(steps,0).visible,[0,1,2,4,8]);
  assert.deepEqual(branchView(steps,4).visible,[0,1,4,5,7]);
  assert.deepEqual(branchView(steps,6).visible,[0,1,4,5,6]);
  assert.deepEqual([...branchView(steps,5).path],[5,4,1,0]);
});
