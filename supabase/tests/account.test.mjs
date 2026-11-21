import fs from 'node:fs';
import { createDb, checker } from './setup.mjs';

const db = await createDb(process.argv[2]);
const { ok, rejects, finish } = checker();

const ADMIN = 'a0000000-0000-0000-0000-000000000001';
const CUST = 'c0000000-0000-0000-0000-000000000001';
const OTHER = 'c0000000-0000-0000-0000-000000000002';
const RIDER_LOGIN = 'd0000000-0000-0000-0000-000000000001';

await db.exec(`
  insert into auth.users values ('${ADMIN}', '264810000001'), ('${CUST}', '264810000003'),
    ('${OTHER}', '264810000004'), ('${RIDER_LOGIN}', '264811110001');
  insert into users (id, phone, name, address, village_zone, latitude, longitude, role) values
    ('${ADMIN}', '+264810000001', 'Store Manager', 'Woermann Brock', 'central', null, null, 'admin'),
    ('${CUST}',  '+264810000003', 'Customer', 'Plot 5', 'north', -17.5, 15.1, 'customer'),
    ('${OTHER}', '+264810000004', 'Neighbour', 'Plot 6', 'north', null, null, 'customer');
  insert into products (sku, name, category, price) values ('A1', 'Bread', 'bakery', 20.00);
  insert into push_tokens (token, user_id) values ('ExponentPushToken[cust]', '${CUST}');
`);
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const pid = (await one(`select id from products`)).id;
const newOrder = async (user) => (await one(`select create_order($1, $2::jsonb, 'eft', 'Gate is green') as o`,
  [user, JSON.stringify([{ product_id: pid, quantity: 2 }])])).o;
const photos = async (user) => (await db.query(`select * from account_deletion_photos($1)`, [user])).rows;

// An open order blocks deletion.
const order = await newOrder(CUST);
await db.query(`update orders set proof_of_payment_url = $2, payment_reference = 'REF1' where id = $1`, [order.id, `${CUST}/${order.id}/1.png`]);
await rejects(photos(CUST), 'OPEN_ORDERS', 'customer with an open order cannot delete yet');
await rejects(db.query(`select anonymise_customer_orders($1, 0)`, [CUST]), 'OPEN_ORDERS', 'anonymise re-checks open orders');

// Admins and riders are refused.
await rejects(photos(ADMIN), 'ADMIN_ACCOUNT', 'admin accounts cannot be deleted from the app');
await one(`select admin_save_driver($1, null, $2::jsonb)`, [ADMIN, JSON.stringify({ name: 'Rider', phone: '+264811110001' })]);
await one(`select rider_claim($1)`, [RIDER_LOGIN]);
await rejects(photos(RIDER_LOGIN), 'RIDER_ACCOUNT', 'rider accounts go through the operator');

// Once closed, the customer's photos are listed, and nobody else's.
await db.query(`update orders set order_status = 'cancelled', receipt_url = $2 where id = $1`, [order.id, `${order.id}/1.jpg`]);
const other = await newOrder(OTHER);
await db.exec(`
  insert into storage.objects (bucket_id, name) values
    ('payment-proofs', '${CUST}/${order.id}/1.png'), ('payment-proofs', '${CUST}/${order.id}/2.png'),
    ('delivery-receipts', '${order.id}/1.jpg'),
    ('payment-proofs', '${OTHER}/${other.id}/1.png'), ('delivery-receipts', '${other.id}/1.jpg');
`);
const listed = (await photos(CUST)).map((p) => `${p.bucket_id}:${p.name}`).sort();
ok(listed.length === 3, `3 photos listed: ${listed.join(', ')}`);
ok(!listed.some((n) => n.includes(OTHER) || n.includes(other.id)), "another customer's photos are never listed");

const anonymised = (await one(`select anonymise_customer_orders($1, 3) as n`, [CUST])).n;
ok(anonymised === 1, 'one order anonymised');
const after = await one(`select * from orders where id = $1`, [order.id]);
ok(after.delivery_address === 'Deleted account' && after.latitude === null && after.customer_notes === null
  && after.payment_reference === null && after.proof_of_payment_url === null && after.receipt_url === null,
  'address, pin, notes, reference and photo links removed');
ok(Number(after.total_amount) > 0 && after.customer_deleted_at, 'amounts kept, deletion time recorded');
ok((await one(`select count(*)::int n from order_items where order_id = $1`, [order.id])).n === 1, 'order items kept');
ok((await one(`select count(*)::int n from order_status_history where changed_by = $1`, [CUST])).n === 0, 'status history no longer names the customer');
const log = await one(`select * from account_deletion_log`);
ok(log.orders_anonymised === 1 && log.photos_deleted === 3 && log.reason === 'customer_request', 'deletion logged without personal data');
ok((await one(`select delivery_address from orders where id = $1`, [other.id])).delivery_address === 'Plot 6', "another customer's order untouched");

// Deleting the auth user removes the profile and push tokens and unlinks the orders.
await db.query(`delete from auth.users where id = $1`, [CUST]);
ok(!(await one(`select 1 from users where id = $1`, [CUST])), 'profile deleted');
ok(!(await one(`select 1 from push_tokens where user_id = $1`, [CUST])), 'push tokens deleted');
ok((await one(`select user_id from orders where id = $1`, [order.id])).user_id === null, 'order kept, no longer linked to anyone');

// Inactive accounts: no order, and no sign-up, in the last 12 months.
const OLD = 'f0000000-0000-0000-0000-000000000001';
const NEVER = 'f0000000-0000-0000-0000-000000000002';
const OLD_OPEN = 'f0000000-0000-0000-0000-000000000003';
const NEWBIE = 'f0000000-0000-0000-0000-000000000004';
const ago = `now() - interval '13 months'`;
await db.exec(`
  insert into auth.users values ('${OLD}', '264810000011'), ('${NEVER}', '264810000012'),
    ('${OLD_OPEN}', '264810000013'), ('${NEWBIE}', '264810000014');
  insert into users (id, phone, name, address, village_zone, created_at) values
    ('${OLD}', '+264810000011', 'Old Customer', 'Plot 11', 'north', ${ago}),
    ('${NEVER}', '+264810000012', 'Never Ordered', 'Plot 12', 'north', ${ago}),
    ('${OLD_OPEN}', '+264810000013', 'Old But Open', 'Plot 13', 'north', ${ago}),
    ('${NEWBIE}', '+264810000014', 'New Customer', 'Plot 14', 'north', now());
  update users set created_at = ${ago} where id in ('${ADMIN}', '${OTHER}');
`);
const oldOrder = await newOrder(OLD);
await db.query(`update orders set order_status = 'cancelled', created_at = ${ago} where id = $1`, [oldOrder.id]);
const stuck = await newOrder(OLD_OPEN);
await db.query(`update orders set created_at = ${ago} where id = $1`, [stuck.id]);

const cutoff = (await one(`select (now() - interval '12 months')::text c`)).c;
const inactive = (await db.query(`select * from inactive_customer_accounts($1::timestamptz, 100)`, [cutoff])).rows.map((r) => r.user_id).sort();
ok(inactive.length === 2 && inactive.includes(OLD) && inactive.includes(NEVER), 'customers with no order, or no sign-up, in 12 months are listed');
ok(!inactive.includes(OLD_OPEN), 'an open order keeps an old account');
ok(!inactive.includes(NEWBIE), 'a new account with no orders yet is kept');
ok(!inactive.includes(OTHER), 'a customer with a recent order is kept');
ok(!inactive.includes(ADMIN), 'admins are never listed');
ok((await db.query(`select * from inactive_customer_accounts($1::timestamptz, 1)`, [cutoff])).rows.length === 1, 'batch limit respected');

await one(`select anonymise_customer_orders($1, 0, 'inactive')`, [OLD]);
ok((await one(`select reason from account_deletion_log order by id desc limit 1`)).reason === 'inactive', 'clean-up deletions are logged as inactive');

// Admin deletes an account on the customer's request.
const UNKNOWN = '99999999-9999-4999-8999-999999999999';
await rejects(db.query(`select admin_begin_customer_deletion($1, $2, 'Asked by phone')`, [OTHER, NEWBIE]), 'NOT_ADMIN', 'only admins can delete other accounts');
await rejects(db.query(`select admin_begin_customer_deletion($1, $2, '')`, [ADMIN, NEWBIE]), 'REASON_REQUIRED', 'a reason is required');
await rejects(db.query(`select admin_begin_customer_deletion($1, $2, 'Asked by phone')`, [ADMIN, UNKNOWN]), 'CUSTOMER_NOT_FOUND', 'unknown customer refused');
await rejects(db.query(`select admin_begin_customer_deletion($1, $2, 'Asked by phone')`, [ADMIN, OTHER]), 'OPEN_ORDERS', 'admin cannot delete while an order is open');
await rejects(db.query(`select admin_begin_customer_deletion($1, $2, 'Asked by phone')`, [ADMIN, ADMIN]), 'ADMIN_ACCOUNT', 'admin accounts cannot be deleted this way');
await one(`select admin_begin_customer_deletion($1, $2, 'Customer phoned; phone lost')`, [ADMIN, NEWBIE]);
const audit = await one(`select * from admin_audit_log where action = 'customer.deleted' order by id desc limit 1`);
ok(audit && audit.actor_id === ADMIN && audit.entity_id === NEWBIE && audit.details.reason === 'Customer phoned; phone lost', 'admin deletion audited with who and why');
await one(`select anonymise_customer_orders($1, 0, 'admin_request')`, [NEWBIE]);
ok((await one(`select reason from account_deletion_log order by id desc limit 1`)).reason === 'admin_request', 'admin deletions are logged as admin_request');

// The account deletion section can be run again on a project that already has it.
const schema = fs.readFileSync(process.argv[2], 'utf8');
const start = schema.indexOf('-- Account deletion (privacy');
const end = schema.indexOf('-- Seed data');
const section = schema.slice(start, schema.lastIndexOf('\n-- ----', end));
const logRows = (await one(`select count(*)::int n from account_deletion_log`)).n;
let rerunError = null;
try { await db.exec(section); } catch (e) { rerunError = e.message; }
ok(rerunError === null, `section runs a second time without errors${rerunError ? `: ${rerunError}` : ''}`);
ok((await one(`select count(*)::int n from account_deletion_log`)).n === logRows, 'existing deletion log kept');
ok((await one(`select user_id from orders where id = $1`, [order.id])).user_id === null, 'existing orders kept');

await db.exec(`grant usage on schema public to authenticated; set role authenticated;`);
await rejects(db.query(`select * from account_deletion_photos($1)`, [OTHER]), 'permission denied', 'app users cannot call the deletion functions directly');
await db.exec('reset role');

finish('ACCOUNT');
