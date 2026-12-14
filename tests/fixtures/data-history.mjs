// Public synthetic migrations. No running database is required.
export const changes = {
  "migrations/001_orders.sql": `CREATE TABLE shop.orders (
  id uuid PRIMARY KEY,
  created_at timestamp,
  legacy_code varchar(60)
);
CREATE INDEX by_created ON shop.orders (created_at);`,
  "migrations/002_checkout.sql": `-- +goose Up
ALTER TABLE shop.orders ADD COLUMN channel text;
CREATE INDEX by_channel ON shop.orders (channel);
ALTER TABLE shop.orders DROP COLUMN legacy_code;
DROP TABLE IF EXISTS shop.order_drafts;

-- +goose Down
DROP INDEX IF EXISTS by_channel;
ALTER TABLE shop.orders DROP COLUMN channel;
ALTER TABLE shop.orders ADD COLUMN legacy_code varchar(60);`,
  "migrations/003_status.js": `module.exports = {
  async up(queryInterface) {
    await queryInterface.addColumn('shop.orders', 'status', { type: 'varchar' });
  },
  async down() {}
};`,
  "clickhouse/metrics.sql": `CREATE TABLE metrics.events (
  shop_id UInt64, created_at DateTime, amount UInt64
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(created_at)
PRIMARY KEY shop_id
ORDER BY (shop_id, created_at)
TTL created_at + INTERVAL 90 DAY;

CREATE TABLE metrics.daily_sales (
  day Date, shop_id UInt64, amount UInt64
) ENGINE = SummingMergeTree()
PARTITION BY toYYYYMM(day)
ORDER BY (shop_id, day)
TTL day + INTERVAL 2 YEAR;

CREATE MATERIALIZED VIEW metrics.sales_by_day
TO metrics.daily_sales AS SELECT
  toDate(created_at) AS day, shop_id, sum(amount) AS amount
FROM metrics.events GROUP BY day, shop_id;

CREATE MATERIALIZED VIEW metrics.by_shop
ENGINE = SummingMergeTree()
ORDER BY shop_id
AS SELECT shop_id, sum(amount) AS amount FROM metrics.events GROUP BY shop_id;

CREATE MATERIALIZED VIEW metrics.imports TO archive.totals AS SELECT * FROM remote.imports;`,
};
