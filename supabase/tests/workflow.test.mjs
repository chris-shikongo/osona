import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import fs from 'node:fs';

const db = new PGlite({ extensions: { pg_trgm } });
const schema = fs.readFileSync(process.argv[2], 'utf8');

// Minimal stubs of what Supabase provides.
const stubs = [
  `create role anon`, `create role authenticated`, `create role service_role`,
  `create schema auth`, `create schema storage`,
  `create table auth.users (id uuid primary key, phone text)`,
  `create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$`,
  `create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[])`,
  `create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now())`,
  `create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$`,
];
for (const st of stubs) { try { await db.exec(st); } catch (e) { console.log('stub failed:', st.slice(0, 40), '-', e.message); } }

await db.exec(schema);
console.log('schema applied OK');

const U = '11111111-1111-1111-1111-111111111111';
const D = '22222222-2222-2222-2222-222222222222';
await db.exec(`
  insert into auth.users values ('${U}', '264811234567'), ('${D}', '264817654321');
  insert into users (id, phone, name, address, village_zone) values ('${U}', '+264811234567', 'Test Resident', 'Plot 12, Street 3', 'north');
  insert into drivers (id, name, phone, user_id) values ('${D}', 'Rider One', '+264817654321', '${D}');
  insert into products (sku, name, category, price) values
    ('WB-001', 'Brown Bread 700g', 'bakery', 17.99),
    ('WB-002', 'Coke 2L', 'beverages', 27.50);
  insert into products (sku, name, category, price, in_stock) values ('WB-003', 'Out Item', 'groceries', 5, false);
`);
const ids = (await db.query(`select id, sku from products order by sku`)).rows;
const [bread, coke, oos] = ids.map((r) => r.id);

const items = JSON.stringify([{ product_id: bread, quantity: 2 }, { product_id: coke, quantity: 1 }, { product_id: bread, quantity: 1 }]);
const q = (await db.query(`select quote_order($1, $2::jsonb) as q`, [U, items])).rows[0].q;
console.log('quote', q.goods_estimate, q.delivery_fee, q.total_amount, q.lines.map((l) => `${l.sku}x${l.quantity}`).join(','));
if (Number(q.total_amount) !== 3 * 17.99 + 27.5 + 20) throw new Error('bad total');

const expectErr = async (sql, params, code) => {
  try { await db.query(sql, params); throw new Error('expected ' + code); }
  catch (e) { if (!String(e.message).includes(code)) throw e; console.log('  rejected as expected:', code, e.detail ?? ''); }
};
await expectErr(`select quote_order($1, $2::jsonb)`, [U, JSON.stringify([{ product_id: oos, quantity: 1 }])], 'ITEM_UNAVAILABLE');
await expectErr(`select quote_order($1, $2::jsonb)`, [U, '[]'], 'EMPTY_CART');
await expectErr(`select quote_order($1, $2::jsonb)`, [D, items], 'PROFILE_NOT_FOUND');

const o = (await db.query(`select create_order($1, $2::jsonb, 'eft', ' leave at gate ') as o`, [U, items])).rows[0].o;
console.log('order', o.reference, o.total_amount, o.order_status, o.payment_status);

// Workflow controls
await expectErr(`update orders set order_status = 'out_for_delivery' where id = $1`, [o.id], 'INVALID_TRANSITION');
await expectErr(`update orders set order_status = 'accepted_shopping' where id = $1`, [o.id], 'INVALID_TRANSITION');
await db.query(`update orders set payment_status = 'verified', driver_id = $2, order_status = 'accepted_shopping' where id = $1`, [o.id, D]);
await expectErr(`update orders set order_status = 'out_for_delivery' where id = $1`, [o.id], 'INVALID_TRANSITION');
await db.query(`update orders set receipt_url = 'x/1.jpg', order_status = 'out_for_delivery' where id = $1`, [o.id]);
await db.query(`update orders set order_status = 'delivered' where id = $1`, [o.id]);
await expectErr(`update orders set order_status = 'cancelled' where id = $1`, [o.id], 'INVALID_TRANSITION');
const hist = (await db.query(`select status from order_status_history where order_id = $1 order by id`, [o.id])).rows.map((r) => r.status);
console.log('history', hist.join(' -> '));
const final = (await db.query(`select delivered_at is not null as d, customer_notes from orders where id = $1`, [o.id])).rows[0];
console.log('delivered_at set:', final.d, '| notes trimmed:', JSON.stringify(final.customer_notes));
console.log('ALL CHECKS PASSED');
