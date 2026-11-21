import { createDb, checker } from './setup.mjs';

const db = await createDb(process.argv[2]);
const { ok, rejects, finish } = checker();

const ADMIN = 'a0000000-0000-0000-0000-000000000001';
const CUST = 'c0000000-0000-0000-0000-000000000001';
const RIDER_LOGIN = 'd0000000-0000-0000-0000-000000000001';
const RIDER2_LOGIN = 'd0000000-0000-0000-0000-000000000002';
const STRANGER = 'e0000000-0000-0000-0000-000000000001';

await db.exec(`
  insert into auth.users values
    ('${ADMIN}', '264810000001'), ('${CUST}', '264810000003'),
    ('${RIDER_LOGIN}', '264811110001'), ('${RIDER2_LOGIN}', '264811110002'), ('${STRANGER}', '264819999999');
  insert into users (id, phone, name, address, village_zone, role) values
    ('${ADMIN}', '+264810000001', 'Store Manager', 'Woermann Brock', 'central', 'admin'),
    ('${CUST}',  '+264810000003', 'Customer', 'Plot 5', 'north', 'customer');
  insert into products (sku, name, category, price) values ('A1', 'Bread', 'bakery', 20.00);
`);

const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const rpc = async (fn, ...args) => {
  const ph = args.map((_, i) => `$${i + 1}`).join(', ');
  return (await one(`select ${fn}(${ph}) as r`, args)).r;
};

const rider = await rpc('admin_save_driver', ADMIN, null, JSON.stringify({ name: 'Rider One', phone: '+264811110001', status: 'available' }));
const rider2 = await rpc('admin_save_driver', ADMIN, null, JSON.stringify({ name: 'Rider Two', phone: '+264811110002', status: 'available' }));

// ---- Linking a rider login --------------------------------------------------------
await rejects(rpc('rider_claim', STRANGER), 'NOT_RIDER', 'unregistered phone is not a rider');
const claimed = await rpc('rider_claim', RIDER_LOGIN);
ok(claimed.id === rider.id && claimed.user_id === RIDER_LOGIN, 'rider login linked by phone number');
ok((await rpc('rider_claim', RIDER_LOGIN)).id === rider.id, 'claim is repeatable for the same login');
await rpc('rider_claim', RIDER2_LOGIN);

// ---- Order to dispatch --------------------------------------------------------------
const pid = (await one(`select id from products`)).id;
const order = await rpc('create_order', CUST, JSON.stringify([{ product_id: pid, quantity: 3 }]), 'eft', null);
await db.query(`update orders set payment_status = 'pending_verification' where id = $1`, [order.id]);
await rpc('admin_verify_payment', ADMIN, order.id);

await rejects(rpc('rider_dispatch', RIDER_LOGIN, order.id, 'x.jpg', 60), 'ORDER_NOT_FOUND', 'cannot dispatch an order not assigned to you');
await rpc('admin_assign_driver', ADMIN, order.id, rider.id);
await rejects(rpc('rider_dispatch', RIDER2_LOGIN, order.id, 'x.jpg', 60), 'ORDER_NOT_FOUND', 'another rider cannot touch it');
await rejects(rpc('rider_dispatch', RIDER_LOGIN, order.id, 'x.jpg', -1), 'INVALID_AMOUNT', 'negative receipt total refused');
await rejects(rpc('rider_dispatch', RIDER_LOGIN, order.id, '', 60), 'RECEIPT_REQUIRED', 'receipt photo required');

const dispatched = await rpc('rider_dispatch', RIDER_LOGIN, order.id, `${order.id}/1.jpg`, 57.4);
ok(dispatched.order_status === 'out_for_delivery' && Number(dispatched.receipt_variance) === -2.6,
  `dispatched with receipt variance N$${dispatched.receipt_variance}`);
ok((await one(`select status from drivers where id = $1`, [rider.id])).status === 'on_delivery', 'rider status becomes On delivery');
ok(!('code' in dispatched) && !JSON.stringify(dispatched).includes('delivery_code'), 'dispatch response does not reveal the code');
await rejects(rpc('rider_set_status', RIDER_LOGIN, 'offline'), 'RIDER_HAS_DELIVERIES', 'cannot go offline with an order on the road');

const { code } = await one(`select code from order_delivery_codes where order_id = $1`, [order.id]);
ok(/^\d{4}$/.test(code), 'a 4-digit delivery code was created');

// ---- Who can see the code -------------------------------------------------------------
await db.exec(`grant usage on schema public, auth to authenticated; grant select on public.orders, public.order_delivery_codes to authenticated;
               grant execute on function auth.uid() to authenticated;`);
const asUser = async (uid, sql) => {
  await db.exec(`set test.uid = '${uid}'; set role authenticated;`);
  try { return (await db.query(sql)).rows; } finally { await db.exec(`reset role; set test.uid = '';`); }
};
ok((await asUser(CUST, `select code from order_delivery_codes`)).length === 1, 'customer can read their delivery code');
ok((await asUser(RIDER_LOGIN, `select code from order_delivery_codes`)).length === 0, 'rider cannot read the delivery code');
ok((await asUser(RIDER_LOGIN, `select id from orders`)).length === 1, 'rider can read the order assigned to them');
await rejects(asUser(CUST, `select token from push_tokens`), 'permission denied', 'push tokens are not readable from the app');

// ---- Confirming delivery ------------------------------------------------------------------
const wrong = code === '0000' ? '1111' : '0000';
const first = await rpc('rider_confirm_delivery', RIDER_LOGIN, order.id, wrong);
ok(first.ok === false && first.attempts_left === 4, 'wrong code refused, 4 attempts left');
for (let i = 0; i < 4; i++) await rpc('rider_confirm_delivery', RIDER_LOGIN, order.id, wrong);
const locked = await rpc('rider_confirm_delivery', RIDER_LOGIN, order.id, code);
ok(locked.ok === false && locked.locked === true, 'after 5 wrong codes even the right code is locked out');

await rejects(rpc('admin_mark_delivered', ADMIN, order.id, ''), 'REASON_REQUIRED', 'admin override needs a reason');
const overridden = await rpc('admin_mark_delivered', ADMIN, order.id, 'Called customer, confirmed received');
ok(overridden.order_status === 'delivered' && overridden.delivered_at, 'admin closed the locked delivery');
const audit = await one(`select details from admin_audit_log where action = 'order.delivered_override'`);
ok(audit.details.failed_code_attempts === 5, 'override audited with the failed attempts');
ok((await one(`select status from drivers where id = $1`, [rider.id])).status === 'available', 'rider back to Available');

// Happy path with the right code
const order2 = await rpc('create_order', CUST, JSON.stringify([{ product_id: pid, quantity: 1 }]), 'fnb_ewallet', null);
await db.query(`update orders set payment_status = 'pending_verification' where id = $1`, [order2.id]);
await rpc('admin_verify_payment', ADMIN, order2.id);
await rpc('admin_assign_driver', ADMIN, order2.id, rider.id);
await rpc('rider_dispatch', RIDER_LOGIN, order2.id, `${order2.id}/1.jpg`, 20);
const code2 = (await one(`select code from order_delivery_codes where order_id = $1`, [order2.id])).code;
const done = await rpc('rider_confirm_delivery', RIDER_LOGIN, order2.id, ` ${code2} `);
ok(done.ok === true && done.order_status === 'delivered', 'right code marks the order delivered');
const hist = (await db.query(`select status, changed_by from order_status_history where order_id = $1 order by id`, [order2.id])).rows;
ok(hist.at(-1).changed_by === RIDER_LOGIN, 'status history records the rider who delivered');
await rejects(rpc('rider_confirm_delivery', RIDER_LOGIN, order2.id, code2), 'INVALID_ORDER_STATE', 'cannot confirm twice');

// ---- Shift status -----------------------------------------------------------------------
ok((await rpc('rider_set_status', RIDER_LOGIN, 'offline')).status === 'offline', 'rider can end their shift');
await rejects(rpc('rider_set_status', RIDER_LOGIN, 'on_delivery'), 'INVALID_RIDER_STATUS', 'rider cannot set On delivery manually');
await rejects(rpc('rider_set_status', STRANGER, 'available'), 'NOT_RIDER', 'non-rider cannot set a status');

finish('RIDER');
