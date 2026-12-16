import assert from "node:assert/strict";
import test from "node:test";
import { scanSource } from "./fixtures/scan-source.mjs";
import { buildCatalog } from "../dist/index.js";

test("the SQL catalog preserves scale, type parameters, time zones and array suffixes",async()=>{
  const {graph}=await scanSource({"schema.sql":`
    CREATE TABLE public.invoices (
      fee numeric(20,4) NOT NULL DEFAULT 0,
      paid_at timestamp(3) with time zone,
      weights double precision[],
      label character varying (64),
      ratios decimal(8, 3)[]
    );
    ALTER TABLE public.invoices ADD COLUMN tax decimal(18, 2) NOT NULL;`});
  const nodes=buildCatalog(graph).nodes;
  for(const [name,type] of Object.entries({fee:"numeric(20,4)",paid_at:"timestamp(3) with time zone",
    weights:"double precision[]",label:"character varying (64)",ratios:"decimal(8, 3)[]",tax:"decimal(18, 2)"})){
    const field=nodes.find(n=>n.id==="column:public.invoices."+name);
    assert.equal(field?.storage?.type,type,name);
    if(name==="fee")assert.equal(field.storage.nullable,false);
  }
});
