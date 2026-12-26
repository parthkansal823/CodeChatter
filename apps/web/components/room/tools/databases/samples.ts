/** A small shop to try a database with: customers, products, orders and what's in them, the same data for every kind. */
import type { Engine } from "./engines";

const CUSTOMERS = [
  ["Asha Rao", "Pune"], ["Tom Becker", "Berlin"], ["Mei Lin", "Singapore"], ["Lucas Silva", "Recife"], ["Zainab Khan", "Lahore"], ["Olga Petrova", "Riga"],
  ["Kwame Mensah", "Accra"], ["Emma Walsh", "Cork"], ["Diego Torres", "Lima"], ["Yuki Sato", "Osaka"], ["Noor Haddad", "Amman"], ["Sam Carter", "Leeds"],
] as const;
const PRODUCTS = [
  ["Notebook", "paper", "4.50", 120], ["Fountain pen", "writing", "29.00", 18], ["Pencil set", "writing", "7.25", 64], ["Desk lamp", "lighting", "42.90", 11], ["Sticky notes", "paper", "3.10", 240],
  ["Backpack", "bags", "68.00", 9], ["Eraser", "writing", "1.20", 300], ["Highlighters", "writing", "8.40", 55], ["Ruler", "tools", "2.75", 90], ["Pencil case", "bags", "12.60", 33],
] as const;
const STATUS = ["delivered", "delivered", "sent", "new", "delivered", "cancelled"] as const;

const day = (n: number) => new Date(Date.UTC(2026, 0, 5 + n)).toISOString().slice(0, 10);
const customers = CUSTOMERS.map(([name, city], i) => ({ id: i + 1, name, email: `${name.toLowerCase().replace(/ /g, ".")}@example.com`, city, joined: day(i * 9) }));
const products = PRODUCTS.map(([name, category, price, stock], i) => ({ id: i + 1, name, category, price, stock }));
const orders = Array.from({ length: 30 }, (_, i) => ({
  id: i + 1,
  customer: ((i * 5) % customers.length) + 1,
  status: STATUS[i % STATUS.length]!,
  at: `${day(60 + i * 3)} ${String(8 + (i % 11)).padStart(2, "0")}:${String((i * 17) % 60).padStart(2, "0")}:00`,
  items: Array.from({ length: 1 + (i % 3) }, (_, j) => ({ product: ((i * 3 + j * 4) % products.length) + 1, quantity: 1 + ((i + j) % 4) })),
}));

const values = (rows: (string | number)[][]) => rows.map((row) => `  (${row.map((v) => (typeof v === "number" ? v : `'${v.replace(/'/g, "''")}'`)).join(", ")})`).join(",\n");

const SQL = `create table customers (
  id integer primary key,
  name varchar(80) not null,
  email varchar(120) not null unique,
  city varchar(60),
  joined date not null
);
create table products (
  id integer primary key,
  name varchar(80) not null,
  category varchar(40) not null,
  price decimal(8, 2) not null,
  in_stock integer not null default 0
);
create table orders (
  id integer primary key,
  customer_id integer not null,
  status varchar(20) not null default 'new',
  ordered_at timestamp not null,
  foreign key (customer_id) references customers (id)
);
create table order_items (
  order_id integer not null,
  product_id integer not null,
  quantity integer not null default 1,
  primary key (order_id, product_id),
  foreign key (order_id) references orders (id),
  foreign key (product_id) references products (id)
);
insert into customers (id, name, email, city, joined) values
${values(customers.map((c) => [c.id, c.name, c.email, c.city, c.joined]))};
insert into products (id, name, category, price, in_stock) values
${values(products.map((p) => [p.id, p.name, p.category, Number(p.price), p.stock]))};
insert into orders (id, customer_id, status, ordered_at) values
${values(orders.map((o) => [o.id, o.customer, o.status, o.at]))};
insert into order_items (order_id, product_id, quantity) values
${values(orders.flatMap((o) => o.items.map((item) => [o.id, item.product, item.quantity])))};
create index orders_by_customer on orders (customer_id);
create view sales_by_product as
  select p.name, p.category, sum(i.quantity) as sold, sum(i.quantity * p.price) as earned
  from products p join order_items i on i.product_id = p.id join orders o on o.id = i.order_id
  where o.status <> 'cancelled'
  group by p.name, p.category;`;

const MONGO = `db.customers.insertMany(${JSON.stringify(customers.map(({ id, joined, ...c }) => ({ _id: id, ...c, joined: `@${joined}@` })), null, 2)});
db.products.insertMany(${JSON.stringify(products.map(({ id, price, ...p }) => ({ _id: id, ...p, price: Number(price) })), null, 2)});
db.orders.insertMany(${JSON.stringify(orders.map((o) => ({ _id: o.id, customer: o.customer, status: o.status, orderedAt: `@${o.at.replace(" ", "T")}Z@`, items: o.items })), null, 2)});
db.orders.createIndex({ customer: 1 })`.replace(/"@([^@"]+)@"/g, 'ISODate("$1")');

const REDIS = [
  ...customers.slice(0, 6).map((c) => `HSET customer:${c.id} name "${c.name}" city ${c.city} email ${c.email}`),
  ...products.map((p) => `ZADD products:by-stock ${p.stock} "${p.name}"`),
  "RPUSH queue:emails order-28 order-29 order-30",
  "SADD cities Pune Berlin Singapore Recife Lahore Riga",
  "SET visits:today 128",
  'SET session:demo "customer 1" EX 3600',
].join("\n");

/** The query that makes the shop, and the first thing worth asking it. */
export function sampleFor(engine: Engine): { load: string; tables: string; ask: string } {
  if (engine === "mongo")
    return { load: MONGO, tables: "customers, products and orders", ask: 'db.orders.aggregate([\n  { $match: { status: "delivered" } },\n  { $group: { _id: "$customer", orders: { $sum: 1 } } },\n  { $sort: { orders: -1 } },\n])' };
  if (engine === "redis") return { load: REDIS, tables: "a few keys of each kind", ask: "HGETALL customer:1\nZRANGE products:by-stock 0 -1 WITHSCORES\nLRANGE queue:emails 0 -1" };
  return {
    load: SQL,
    tables: "customers, products and orders",
    ask: "-- Who has spent the most\nselect c.name, count(distinct o.id) as orders, sum(i.quantity * p.price) as spent\nfrom customers c\njoin orders o on o.customer_id = c.id\njoin order_items i on i.order_id = o.id\njoin products p on p.id = i.product_id\ngroup by c.name\norder by spent desc;",
  };
}
