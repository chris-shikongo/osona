import { createDb, checker } from './setup.mjs';

const db = await createDb(process.argv[2]);
const { ok, rejects, finish } = checker();

const ADMIN = 'a0000000-0000-0000-0000-000000000001';
const ADMIN2 = 'a0000000-0000-0000-0000-000000000002';
const CUST = 'c0000000-0000-0000-0000-000000000001';

await db.exec(`
  insert into auth.users values ('${ADMIN}', '264810000001'), ('${ADMIN2}', '264810000002'), ('${CUST}', '264810000003');
  insert into users (id, phone, name, address, village_zone, role) values
    ('${ADMIN}',  '+264810000001', 'Store Manager', 'Woermann Brock', 'central', 'admin'),
    ('${ADMIN2}', '+264810000002', 'Second Admin',  'Woermann Brock', 'central', 'admin'),
    ('${CUST}',   '+264810000003', 'Customer',      'Plot 5',         'north',   'customer');
`);

const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const rpc = async (fn, ...args) => {
  const ph = args.map((_, i) => `$${i + 1}`).join(', ');
  return (await one(`select ${fn}(${ph}) as r`, args)).r;
};

// ---- Catalogue import -------------------------------------------------------
const bad = await rpc('admin_import_products', ADMIN, JSON.stringify([
  { sku: 'A1', name: 'Bread', category: 'Bakery', price: 17.99 },
  { sku: 'A2', name: 'Milk', category: 'Dairy', price: 21 },
  { sku: '', name: 'No sku', category: 'bakery', price: 1 },
  { sku: 'A1', name: 'Dup', category: 'bakery', price: 2 },
]));
ok(bad.ok === false && bad.errors.length === 4, `invalid import rejected with ${bad.errors?.length} row errors`);
ok((await one(`select count(*)::int n from products`)).n === 0, 'invalid import changed nothing (all-or-nothing)');

const good = await rpc('admin_import_products', ADMIN, JSON.stringify([
  { sku: 'A1', name: 'Brown Bread 700g', category: 'Bakery', price: 17.99 },
  { sku: 'A2', name: 'Coke 2L', category: 'beverages', price: 27.5, in_stock: true },
]));
ok(good.ok && good.inserted === 2 && good.updated === 0, `import inserted ${good.inserted}`);
const again = await rpc('admin_import_products', ADMIN, JSON.stringify([
  { sku: 'A1', name: 'Brown Bread 700g', category: 'bakery', price: 18.49 },
  { sku: 'A3', name: 'Sugar 2kg', category: 'Groceries', price: 39.99 },
]));
ok(again.inserted === 1 && again.updated === 1 && again.price_changes === 1, 're-import updates by SKU and counts price changes');
await rejects(rpc('admin_import_products', CUST, '[{"sku":"X"}]'), 'NOT_ADMIN', 'customer cannot import');

// ---- Product edit -----------------------------------------------------------
const bread = await one(`select id from products where sku = 'A1'`);
const edited = await rpc('admin_update_product', ADMIN, bread.id, JSON.stringify({ price: 19, in_stock: false }));
ok(Number(edited.price) === 19 && edited.in_stock === false, 'product price and stock updated');
await rejects(rpc('admin_update_product', ADMIN, bread.id, '{"category":"nope"}'), 'CATEGORY_NOT_FOUND', 'unknown category refused');
await db.query(`update products set in_stock = true`);

// ---- Riders -----------------------------------------------------------------
const rider = await rpc('admin_save_driver', ADMIN, null, JSON.stringify({ name: 'Rider One', phone: '+264811112222' }));
ok(rider.status === 'offline' && rider.vehicle_type === 'scooter', 'rider created (offline scooter by default)');

// ---- Order: verify / reject / assign / cancel ---------------------------------
const items = JSON.stringify([{ product_id: bread.id, quantity: 2 }]);
const order = await rpc('create_order', CUST, items, 'eft', null);
const ownOrder = await rpc('create_order', ADMIN, items, 'eft', null);

await rejects(rpc('admin_verify_payment', ADMIN, order.id), 'INVALID_PAYMENT_STATE', 'cannot verify before proof is submitted');
await db.query(`update orders set payment_status = 'pending_verification' where id in ($1, $2)`, [order.id, ownOrder.id]);

await rejects(rpc('admin_verify_payment', ADMIN, ownOrder.id), 'SELF_APPROVAL', 'admin cannot verify own order');
ok((await rpc('admin_verify_payment', ADMIN2, ownOrder.id)).payment_status === 'verified', 'a second admin can verify it');

await rejects(rpc('admin_reject_payment', ADMIN, order.id, ' '), 'REASON_REQUIRED', 'reject needs a reason');
const rejected = await rpc('admin_reject_payment', ADMIN, order.id, 'Amount does not match');
ok(rejected.payment_status === 'rejected' && rejected.rejection_reason === 'Amount does not match', 'payment rejected with reason');

await db.query(`update orders set payment_status = 'pending_verification' where id = $1`, [order.id]); // customer resubmits
await rejects(rpc('admin_assign_driver', ADMIN, order.id, rider.id), 'DRIVER_OFFLINE', 'offline rider cannot be assigned');
await rpc('admin_save_driver', ADMIN, rider.id, '{"status":"available"}');
await rejects(rpc('admin_assign_driver', ADMIN, order.id, rider.id), 'INVALID_PAYMENT_STATE', 'cannot assign before payment verified');

const verified = await rpc('admin_verify_payment', ADMIN, order.id);
ok(verified.payment_verified_by === ADMIN && verified.payment_verified_at, 'verifier and time recorded');
const assigned = await rpc('admin_assign_driver', ADMIN, order.id, rider.id);
ok(assigned.order_status === 'accepted_shopping' && assigned.driver_id === rider.id, 'assigning a rider moves order to Shopping in Progress');

const hist = await one(`select changed_by from order_status_history where order_id = $1 and status = 'accepted_shopping'`, [order.id]);
ok(hist.changed_by === ADMIN, 'status history records which admin made the change');

await rejects(rpc('admin_cancel_order', ADMIN, order.id, ''), 'REASON_REQUIRED', 'cancel needs a reason');
const cancelled = await rpc('admin_cancel_order', ADMIN, order.id, 'Customer requested');
ok(cancelled.order_status === 'cancelled' && cancelled.refund_due === true, 'cancelling a paid order flags refund due');
await rejects(rpc('admin_cancel_order', ADMIN, order.id, 'again'), 'INVALID_ORDER_STATE', 'cannot cancel twice');

// ---- Audit log ----------------------------------------------------------------
const actions = (await db.query(`select action from admin_audit_log order by id`)).rows.map((r) => r.action);
ok(actions.includes('payment.verified') && actions.includes('payment.rejected') && actions.includes('order.cancelled')
  && actions.includes('catalogue.imported') && actions.includes('driver.updated'), `audit trail: ${actions.join(', ')}`);
await rejects(db.query(`delete from admin_audit_log`), 'AUDIT_LOG_IMMUTABLE', 'audit log cannot be deleted');
await rejects(db.query(`update admin_audit_log set action = 'x'`), 'AUDIT_LOG_IMMUTABLE', 'audit log cannot be edited');

// ---- Daily report ---------------------------------------------------------------
const today = (await one(`select (now() at time zone 'Africa/Windhoek')::date::text d`)).d;
const report = await rpc('admin_daily_report', ADMIN, today);
ok(report.orders_total === 2 && report.refunds_due === 1, `report: ${report.orders_total} orders, ${report.refunds_due} refund due`);
const paid = await one(`select sum(total_amount)::text s from orders where payment_status = 'verified'`);
ok(Number(report.verified_payments) === Number(paid.s), `report verified payments N$${report.verified_payments} (includes paid order now due a refund)`);
await rejects(rpc('admin_daily_report', CUST, today), 'NOT_ADMIN', 'customer cannot read report');

// ---- Client access ----------------------------------------------------------------
await db.exec(`grant usage on schema public to authenticated; set test.uid = '${ADMIN}'; set role authenticated;`);
await rejects(db.query(`select admin_verify_payment('${ADMIN}', '${order.id}')`), 'permission denied', 'admin functions not callable from the app directly');
await db.exec('reset role');

finish('ADMIN');
