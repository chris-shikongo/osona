import { createDb, checker } from './setup.mjs';

const db = await createDb(process.argv[2]);
const { ok, rejects, finish } = checker();

const CUST = 'c0000000-0000-0000-0000-000000000001';
await db.exec(`
  insert into auth.users values ('${CUST}', '264810000003');
  insert into users (id, phone, name, address, village_zone) values ('${CUST}', '+264810000003', 'Customer', 'Plot 5', 'north');
  insert into products (sku, name, category, price) values ('A1', 'Bread', 'bakery', 20.00);
`);
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const pid = (await one(`select id from products`)).id;
const newOrder = async () => (await one(`select create_order($1, $2::jsonb, 'eft', null) as o`, [CUST, JSON.stringify([{ product_id: pid, quantity: 1 }])])).o;

// An old delivered order with both photos, an old resubmitted screenshot, an old open order, and a recent order.
const done = await newOrder();
const open = await newOrder();
const recent = await newOrder();
await db.query(`update orders set order_status = 'cancelled', proof_of_payment_url = $2, receipt_url = $3 where id = $1`,
  [done.id, `${CUST}/${done.id}/2.png`, `${done.id}/1.jpg`]);
await db.query(`update orders set proof_of_payment_url = $2 where id = $1`, [open.id, `${CUST}/${open.id}/1.png`]);
await db.query(`update orders set proof_of_payment_url = $2 where id = $1`, [recent.id, `${CUST}/${recent.id}/1.png`]);

const old = `now() - interval '13 months'`;
await db.exec(`
  insert into storage.objects (bucket_id, name, created_at) values
    ('payment-proofs',    '${CUST}/${done.id}/1.png', ${old}),
    ('payment-proofs',    '${CUST}/${done.id}/2.png', ${old}),
    ('delivery-receipts', '${done.id}/1.jpg',         ${old}),
    ('payment-proofs',    '${CUST}/${open.id}/1.png', ${old}),
    ('payment-proofs',    '${CUST}/${recent.id}/1.png', now()),
    ('product-images',    'bread.jpg',                ${old});
`);

const cutoff = (await one(`select (now() - interval '12 months')::text c`)).c;
const due = (await db.query(`select * from photos_due_for_deletion($1::timestamptz, 100)`, [cutoff])).rows;
const names = due.map((r) => r.name).sort();
ok(due.length === 3, `3 photos due: ${names.join(', ')}`);
ok(names.includes(`${CUST}/${done.id}/1.png`), 'old screenshot replaced by a resubmission is included');
ok(!names.includes(`${CUST}/${open.id}/1.png`), 'photo of a still-open order is kept, however old');
ok(!names.includes(`${CUST}/${recent.id}/1.png`), 'recent photo is kept');
ok(!due.some((r) => r.bucket_id === 'product-images'), 'product images are never touched');
ok((await db.query(`select * from photos_due_for_deletion($1::timestamptz, 2)`, [cutoff])).rows.length === 2, 'batch limit respected');

const purged = (await one(`select mark_photos_purged($1::timestamptz, $2::jsonb) as n`, [cutoff, JSON.stringify(due)])).n;
ok(purged === 1, 'one order had its photo links cleared');
const after = await one(`select proof_of_payment_url, receipt_url, photos_purged_at, total_amount from orders where id = $1`, [done.id]);
ok(after.proof_of_payment_url === null && after.receipt_url === null && after.photos_purged_at, 'links cleared and purge time recorded');
ok(Number(after.total_amount) > 0, 'order amounts are kept');
ok((await one(`select proof_of_payment_url from orders where id = $1`, [open.id])).proof_of_payment_url !== null, 'open order untouched');

const log = (await db.query(`select bucket, objects_deleted from retention_log order by bucket`)).rows;
ok(log.length === 2 && log[0].bucket === 'delivery-receipts' && log[0].objects_deleted === 1 && log[1].objects_deleted === 2,
  `retention log: ${log.map((l) => `${l.bucket}=${l.objects_deleted}`).join(', ')}`);

await db.exec(`grant usage on schema public to authenticated; set role authenticated;`);
await rejects(db.query(`select * from photos_due_for_deletion(now(), 10)`), 'permission denied', 'app users cannot call the retention functions');
await db.exec('reset role');

finish('RETENTION');
