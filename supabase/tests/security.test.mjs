import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import fs from 'node:fs';
const db = new PGlite({ extensions: { pg_trgm } });
for (const st of [`create role anon`,`create role authenticated`,`create role service_role`,`create schema auth`,`create schema storage`,
 `create table auth.users (id uuid primary key, phone text)`,
 `create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$`,
 `create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[])`,
 `create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text, created_at timestamptz default now())`,
 `create function storage.foldername(name text) returns text[] language sql as $$ select string_to_array(name, '/') $$`]) await db.exec(st);
await db.exec(fs.readFileSync(process.argv[2], 'utf8'));
// Mirror Supabase default grants.
await db.exec(`grant usage on schema public, auth to authenticated; grant select, insert, update, delete on all tables in schema public to authenticated;
  revoke insert, update, delete on public.orders, public.order_items, public.order_status_history from authenticated; revoke update on public.users from authenticated; grant update (name, address, village_zone, latitude, longitude) on public.users to authenticated;
  grant execute on function auth.uid() to authenticated;`);
const A='aaaaaaaa-0000-0000-0000-000000000001', B='bbbbbbbb-0000-0000-0000-000000000002';
await db.exec(`insert into auth.users values ('${A}','264811111111'),('${B}','264812222222');
  insert into users (id, phone, name, address, village_zone) values ('${B}','+264812222222','Other','Plot 9','south');
  insert into products (sku,name,category,price) values ('P1','Milk','groceries',10);`);
const pid=(await db.query(`select id from products`)).rows[0].id;
await db.query(`select create_order('${B}', $1::jsonb, 'eft')`, [JSON.stringify([{product_id:pid,quantity:1}])]);
let failures = 0;
const as = async (uid, sql, label, expectOk) => {
  try { await db.exec(`set test.uid = '${uid}'; set role authenticated;`); const r = await db.query(sql); await db.exec('reset role');
        if (!expectOk) failures++; console.log(expectOk ? 'OK  ' : 'FAIL', label, '->', r.affectedRows ?? r.rows.length, 'rows', JSON.stringify(r.rows).slice(0,80)); }
  catch (e) { await db.exec('reset role'); if (expectOk) failures++; console.log(expectOk ? 'FAIL' : 'OK  ', label, '-> denied:', e.message.slice(0,70)); }
};
await as(A, `insert into users (id, phone, name, address, village_zone) values ('${A}','+264819999999','Spoof','Plot 1','north')`, 'spoofed phone insert', false);
await as(A, `insert into users (id, phone, name, address, village_zone, role) values ('${A}','+264811111111','Self Admin','Plot 1','north','admin')`, 'self-admin insert', false);
await as(A, `insert into users (id, phone, name, address, village_zone) values ('${A}','+264811111111','Resident A','Plot 1','north')`, 'valid own insert', true);
await as(A, `update users set role = 'admin' where id = '${A}'`, 'role escalation update', false);
await as(A, `update users set address = 'Plot 2' where id = '${A}' returning address`, 'own address update', true);
await as(A, `select id from orders`, 'A sees B orders (expect 0 rows)', true);
await as(B, `select reference from (select 'OSN-'||order_number reference from orders) x`, 'B sees own orders', true);
await as(B, `update orders set delivery_fee = 0`, 'B edits own order total', false);
await as(A, `select quote_order('${A}', '[]'::jsonb)`, 'client calls quote_order', false);

console.log(failures ? `${failures} SECURITY CHECK(S) FAILED` : 'ALL SECURITY CHECKS PASSED');
process.exit(failures ? 1 : 0);
