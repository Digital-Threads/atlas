import assert from "node:assert/strict";
import test from "node:test";
import { buildRequestIndex, buildCatalog, historyTable, indexCatalog, removed } from "../dist/index.js";
import { scanSource } from "./fixtures/scan-source.mjs";
import { changes } from "./fixtures/data-history.mjs";

test("migration history keeps separate phases, destructive targets and line numbers without phantom tables", async () => {
  const {graph} = await scanSource(changes);
  const {nodes} = indexCatalog(buildCatalog(graph));
  const {operations, rollback} = nodes.get("migration:migrations/002_checkout.sql").migration;
  assert.equal(rollback,"detected");
  assert.deepEqual(operations.map(op=>[op.phase,op.line,op.action,op.name??op.table]),[
    ["up",2,"alter","channel"],["up",3,"create","by_channel"],["up",4,"drop","legacy_code"],
    ["up",5,"drop","shop.order_drafts"],["down",8,"drop","by_channel"],["down",9,"drop","channel"],["down",10,"alter","legacy_code"],
  ]);
  assert.equal(operations.filter(op=>op.phase==="up" && removed(op)).length,2);
  assert.ok(!nodes.has("table:shop.order_drafts"));
  assert.ok(graph.edges.some(e=>e.type==="drops" && e.to==="column:shop.orders.legacy_code"));
  assert.ok(!graph.edges.some(e=>e.type==="drops" && e.to==="column:shop.orders.channel"));
  assert.equal(nodes.get("migration:migrations/001_orders.sql").migration.rollback,"missing");
  const orm = nodes.get("migration:migrations/003_status.js").migration;
  assert.equal(orm.rollback,"empty");
  assert.equal(orm.operations[0].name,"status");
});

test("repeat calls, scoped templates, rollback-only structures and dynamic SQL are distinct", async () => {
  const {graph} = await scanSource({
    "migrations/014.ts": [
      "const table = 'orders';",
      "export class Change {",
      "  async up(db) {",
      "    // db.query('DROP TABLE fake')",
      "    await db.query(\`ALTER TABLE ${table} ADD COLUMN flag text\`);",
      "    await db.query('DELETE FROM orders');",
      "    await db.query('DELETE FROM orders');",
      "    await db.execute(sql\`CREATE TABLE sales (id int)\`);",
      "  }",
      "  async down(db) {",
      "    const table = 'restored';",
      "    await db.query(\`CREATE TABLE ${table} (id int)\`);",
      "  }",
      "}",
    ].join("\n"),
    "migrations/015.js": "exports.up = async db => db.query(buildQuery()); exports.down = async db => db.query(dynamic)",
    "migrations/016.down.sql":"DROP TABLE orders;",
    "migrations/017.sql": "/* DROP TABLE fake; */\nINSERT INTO sales VALUES ('x; DROP TABLE fake;');\nDO $$ BEGIN DROP TABLE fake; END $$;\n-- migrate:down\nTRUNCATE sales;",
  });
  const index = indexCatalog(buildCatalog(graph));
  const find = file=>index.nodes.get("migration:migrations/"+file).migration;
  assert.deepEqual(find("014.ts").operations.map(op=>[op.phase,op.line,op.table]),[
    ["up",5,"orders"],["up",6,"orders"],["up",7,"orders"],["up",8,"sales"],["down",12,"restored"],
  ]);
  assert.ok(!index.nodes.has("table:restored"));
  assert.equal(find("015.js").rollback,"unknown");
  assert.equal(find("015.js").operations[0].action,"unknown");
  assert.equal(find("016.down.sql").operations[0].phase,"down");
  assert.deepEqual(find("017.sql").operations.map(op=>[op.line,op.action]),[[2,"insert"],[3,"unknown"],[5,"truncate"]]);
  assert.ok(!JSON.stringify([...index.nodes.values()]).includes("DROP TABLE fake"));
});

test("ClickHouse lineage follows TO and JOIN, preserves external names and excludes engine arguments", async () => {
  const {graph} = await scanSource({...changes,
    "clickhouse/replica.sql": `CREATE MATERIALIZED VIEW metrics.local ENGINE = ReplicatedMergeTree('/private/secret', 'replica')
ORDER BY (shop_id, created_at) AS SELECT * FROM metrics.events AS e JOIN metrics.daily_sales AS d ON e.shop_id = d.shop_id;`});
  const catalog = indexCatalog(buildCatalog(graph));
  const get = id=>catalog.nodes.get(id).clickhouse;
  const events = get("table:metrics.events");
  assert.equal(events.primaryKey,"shop_id");
  assert.equal(events.orderBy,"(shop_id, created_at)");
  assert.equal(events.partitionBy,"toYYYYMM(created_at)");
  assert.equal(events.ttl,"created_at + INTERVAL 90 DAY");
  assert.equal(catalog.nodes.get("materialized_view:metrics.sales_by_day").line,16);
  const sales = get("materialized_view:metrics.sales_by_day");
  assert.deepEqual(sales.sources,["metrics.events"]);
  assert.equal(sales.target,"metrics.daily_sales");
  assert.equal(get("materialized_view:metrics.imports").target,"archive.totals");
  assert.equal(get("materialized_view:metrics.by_shop").orderBy,"shop_id");
  const replica = get("materialized_view:metrics.local");
  assert.deepEqual(replica.sources,["metrics.events","metrics.daily_sales"]);
  assert.equal(replica.engine,"ReplicatedMergeTree");
  assert.doesNotMatch(JSON.stringify([...catalog.nodes.values()]),/private\/secret|AS SELECT/);
  const shared = indexCatalog({nodes:["a","b"].map(project=>({project, type:"table", id:project+"::table:metrics.events"})),edges:[]});
  assert.equal(historyTable(shared,{project:"b"},"metrics.events").project,"b");
  assert.equal(historyTable(shared,{project:"other"},"metrics.events"),undefined);
});

test("multiple ALTER and DROP targets, quoted DDL on a cluster and an explicit view target",async ()=>{
  const {graph} = await scanSource({"migrations/5.sql":[
    "CREATE TABLE `db`.`incoming` ON CLUSTER analytics (id UInt64) ENGINE = MergeTree() ORDER BY id;",
    "CREATE MATERIALIZED VIEW db.forward TO db.storage AS SELECT id FROM `db`.`incoming`;",
    "ALTER TABLE orders ADD COLUMN active boolean, DROP COLUMN old;",
    "DROP TABLE IF EXISTS old_a, old_b;",
    "-- migrate:down",
    "CREATE TABLE old_a (id int);",
  ].join("\n")});
  const {nodes} = indexCatalog(buildCatalog(graph));
  const migration = nodes.get("migration:migrations/5.sql").migration;
  assert.deepEqual(migration.operations.slice(2).map(o=>[o.line,o.name??o.table,o.change??o.action]),[
    [3,"active","add"],[3,"old","drop"],[4,"old_a","drop"],[4,"old_b","drop"],[6,"old_a","create"],
  ]);
  assert.ok(!nodes.has("table:old_a"));
  assert.equal(nodes.get("table:db.incoming").clickhouse.engine,"MergeTree()");
  assert.deepEqual(nodes.get("materialized_view:db.forward").clickhouse.sources,["db.incoming"]);
});

test("Insert history counts forward files per table, exposes identifiers and keeps values private",async()=>{
  const {graph}=await scanSource({
    "migrations/001.sql":'CREATE TABLE events (id int, "startAt" text); CREATE TABLE logs (id int);',
    "migrations/002.sql":'INSERT INTO public.events (id, "startAt") VALUES (1, now()),(2, coalesce(null, now())) ON CONFLICT (id) DO NOTHING;\nINSERT INTO events(id,"startAt") VALUES(3, \'private text ON CONFLICT DO NOTHING\');\n-- migrate:down\nINSERT INTO logs(id) VALUES(4);',
    "migrations/003.sql":'UPDATE events SET id=2; INSERT INTO logs (id) VALUES (9);',
  });
  const catalog=buildCatalog(graph);
  const ops=indexCatalog(catalog).nodes.get("migration:migrations/002.sql").migration.operations;
  assert.deepEqual(ops[0].columns,["id","startAt"]);
  assert.equal(ops[0].skipConflict,true);
  assert.equal(ops[1].skipConflict,undefined);
  assert.equal(JSON.stringify(catalog).includes("private text"),false);
  assert.deepEqual(buildRequestIndex(graph).insertMigrations,{"table:events":1,"table:logs":1});
});
