import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { buildCatalog, GraphQuery, indexCatalog, indexDatabase, tableAccess } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";
import { databaseFiles } from "./fixtures/database.mjs";

test("A34 · physical names, both FK directions, parallel and recursive keys, first and last rows",async()=>{
  const {graph,outputPath}=await scanSource(databaseFiles(180));
  const catalog=indexCatalog(buildCatalog(graph));
  const tables=indexDatabase(catalog);
  const query=new GraphQuery(graph);
  assert.equal(tables.size,186);
  assert.equal(tables.size,query.findTables().length);
  assert.match(await readFile(resolve(outputPath,"report.md"),"utf8"),/- Tables: 186\b/);
  assert.ok(tables.has("table:bulk.t179"));
  const orders=tables.get("table:billing.orders");
  assert.equal(orders.name,"orders");
  assert.equal(orders.schema,"billing");
  assert.equal(orders.database,"SQL database");
  assert.equal(orders.columns.length,5);
  assert.equal(orders.columns.find(c=>c.name==="id").nullable,false);
  assert.equal(orders.keys[0].name,"order_key_unique");
  assert.deepEqual(orders.indexes[0].columns,["buyer_id","order_key"]);
  const people=tables.get("table:identity.people");
  assert.equal(people.links.filter(l=>l.kind==="fk").length,2);
  assert.equal(people.links.filter(l=>l.kind==="incomplete").length,1);
  assert.equal(orders.links.filter(l=>l.from===l.to).length,1);
  assert.equal(orders.links.length,3);
  assert.equal(tables.get("table:other.orders").links.length,0);
  const post=tables.get("table:Post"),member=tables.get("table:Member");
  assert.equal(member.name,"members");
  assert.equal(member.schema,"identity");
  assert.equal(member.model,"Member");
  assert.deepEqual(member.keys[0].columns,["tenant_id","member_id"]);
  assert.ok(member.columns.every(c=>c.primary));
  assert.deepEqual(post.indexes[0].columns,["tenant_key","author_id"]);
  const fk=post.links.find(l=>l.kind==="fk");
  assert.deepEqual(fk.source,["tenant_key","author_id"]);
  assert.deepEqual(fk.target,["tenant_id","member_id"]);
  assert.equal(member.links.filter(l=>l.kind==="association").length,1);
  assert.ok(member.links.includes(fk));
});

test("A34 · project scopes and read/write evidence never cross a namesake or FK",()=>{
  const nodes=["a","b"].flatMap(p=>["table","model","entity","method"].map(type=>({
    id:p+"::"+type,type,label:type==="method"?"find":"User",metadata:{projectId:p}
  })));
  const edges=[{id:"read",from:"a::method",to:"a::table",type:"reads",metadata:{callSites:[{startLine:7}]}},
    {id:"write",from:"b::method",to:"b::table",type:"writes",metadata:{orm:"prisma"}}];
  const catalog=indexCatalog(buildCatalog({project:{createdAt:"now"},nodes,edges}));
  assert.equal(indexDatabase(catalog).size,2);
  const tables=indexDatabase(catalog,"a");
  assert.deepEqual([...tables.keys()],["a::table"]);
  assert.deepEqual(tableAccess(catalog,"a::table").map(a=>[a.item.id,a.type,a.lines]),[["a::method","reads",[7]]]);
  assert.equal(tableAccess(catalog,"b::table")[0].inferred,true);
});
test("A34 · the installed catalog carries only declared database facts and follows ORM calls to code",async()=>{
  const {graph}=await scanSource({
    "src/users.ts":`import { Injectable } from "@nestjs/common";
@Injectable()
class UsersService {
  constructor(private prisma: PrismaService) {}
  save() { return this.prisma.user.create({data:{}}); }
  read() { return this.prisma.user.findMany(); }
}`,
    "prisma/schema.prisma":`model User {
  id Int @id
  status String @default("private_default_value")
}`,
  });
  const catalog=buildCatalog(graph);
  assert.ok(!JSON.stringify(catalog).includes("private_default_value"));
  const access=tableAccess(indexCatalog(catalog),"table:User");
  assert.deepEqual(access.find(a=>a.type==="writes").lines,[5]);
  assert.deepEqual(access.find(a=>a.type==="reads").lines,[6]);
  assert.ok(access.every(a=>a.inferred));
});

test("ERD counts a physical field once and keeps the SQL and model declarations",()=>{
  const table=id=>({id,label:id,type:"table"});
  const column=(id,name,file,type,property=name)=>({id,label:id,type:"column",file,storage:{name,type,property}});
  const nodes=[table("a"),table("b"),column("mapped","owner_id","model.ts","DataType.UUID","ownerId"),
    column("sql","owner_id","schema.sql","uuid"),column("other","owner_id","b.sql","uuid"),
    column("case","OWNER_ID","schema.sql","text")];
  const edges=["mapped","sql","mapped","case","other"].map((to,i)=>({
    id:String(i),type:"has_column",to,from:to==="other"?"b":"a",
  }));
  for(const order of [edges,edges.slice().reverse()]){
    const entries=indexDatabase(indexCatalog({nodes,edges:order,revision:"demo"}));
    const {columns}=entries.get("a");
    assert.equal(columns.length,2);
    const field=columns.find(c=>c.name==="owner_id");
    assert.equal(field.property,"ownerId");
    assert.equal(field.type,"uuid");
    assert.deepEqual(field.definitions.map(item=>item.id).sort(),["mapped","sql"]);
    assert.equal(entries.get("b").columns.length,1);
  }
});
