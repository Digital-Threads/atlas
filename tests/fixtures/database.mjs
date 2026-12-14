// Physical names deliberately differ from Prisma properties. SQL has two links
// to the same target, a self-reference and an incomplete target declaration.
export function databaseFiles(count=0) {
  const tables=Array.from({length:count},(_,i)=>"CREATE TABLE bulk.t"+String(i).padStart(3,"0")+" (id integer PRIMARY KEY);");
  return {
    "prisma/schema.prisma":`model Member {
  tenantId Int @map("tenant_id")
  userId Int @map("member_id")
  posts Post[]
  @@id([tenantId, userId])
  @@map("members")
  @@schema("identity")
}
model Post {
  id Int @id
  tenantId Int @map("tenant_key")
  author Int @map("author_id")
  owner Member @relation(fields: [tenantId, author], references: [tenantId, userId])
  @@map("posts")
  @@schema("content")
  @@index([tenantId, author], map: "by_author")
}`,
    "migrations/001.sql":`CREATE TABLE identity.people (id uuid PRIMARY KEY, email text UNIQUE);
CREATE TABLE billing.orders (
  id uuid PRIMARY KEY,
  buyer_id uuid NOT NULL REFERENCES identity.people(id),
  reviewer_id uuid REFERENCES identity.people(id),
  previous_id uuid REFERENCES billing.orders(id),
  order_key text,
  CONSTRAINT order_key_unique UNIQUE (buyer_id, order_key)
);
CREATE INDEX by_buyer ON billing.orders (buyer_id, order_key);
CREATE TABLE billing.comments (owner uuid REFERENCES identity.people);
CREATE TABLE other.orders (id uuid PRIMARY KEY);
`+tables.join("\n"),
  };
}
