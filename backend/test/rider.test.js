const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const request = require('supertest');

process.env.SUPABASE_URL = 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';

const RIDER_USER = 'dddddddd-1111-4111-8111-111111111111';
const CUSTOMER = 'cccccccc-2222-4222-8222-222222222222';
const ADMIN = 'aaaaaaaa-3333-4333-8333-333333333333';
const ORDER = '33333333-3333-4333-8333-333333333333';
const DRIVER = '44444444-4444-4444-8444-444444444444';
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64)]);
const PDF = Buffer.from('%PDF-1.4 fake pdf content here');

// ---- Fake Supabase -----------------------------------------------------------------
const state = {};
function reset() {
  Object.assign(state, {
    rpc: [], rpcResults: {}, rpcErrors: {}, queries: [], tables: {}, uploads: [], removed: [], upserts: [], pushes: [],
  });
}

function builder(table) {
  const q = { table, calls: [] };
  state.queries.push(q);
  const rows = () => {
    let r = state.tables[table] ?? [];
    for (const [m, a] of q.calls) if (m === 'eq') r = r.filter((x) => !(a[0] in x) || x[a[0]] === a[1]);
    return r;
  };
  const b = new Proxy({}, {
    get(_t, prop) {
      if (prop === 'then') return (resolve) => resolve({ data: rows(), error: null });
      if (prop === 'maybeSingle') {
        return async () => {
          if (table === 'users') {
            const id = q.calls.find((c) => c[0] === 'eq')?.[1][1];
            return { data: { id, name: 'Manager', role: id === ADMIN ? 'admin' : 'customer' }, error: null };
          }
          return { data: rows()[0] ?? null, error: null };
        };
      }
      if (prop === 'upsert') return (row) => { state.upserts.push({ table, row }); return b; };
      return (...args) => { q.calls.push([prop, args]); return b; };
    },
  });
  return b;
}

const fake = {
  auth: {
    getUser: async (token) => {
      const id = { rider: RIDER_USER, customer: CUSTOMER, admin: ADMIN }[token];
      return id ? { data: { user: { id } }, error: null } : { data: { user: null }, error: { message: 'bad' } };
    },
  },
  from: (t) => builder(t),
  rpc: async (fn, args) => {
    state.rpc.push({ fn, args });
    if (fn === 'rider_claim' && args.p_user !== RIDER_USER) return { data: null, error: { message: 'NOT_RIDER' } };
    if (state.rpcErrors[fn]) return { data: null, error: state.rpcErrors[fn] };
    return { data: state.rpcResults[fn] ?? { id: DRIVER, user_id: RIDER_USER, name: 'Rider One', status: 'available' }, error: null };
  },
  storage: {
    from: (bucket) => ({
      upload: async (p, buf, opts) => { state.uploads.push({ bucket, p, ...opts }); return { error: null }; },
      remove: async (paths) => { state.removed.push(...paths); return { error: null }; },
      createSignedUrl: async (p) => ({ data: { signedUrl: `https://signed/${p}` } }),
    }),
  },
};
require.cache[path.resolve(__dirname, '../src/lib/supabase.js')] = { id: 's', filename: 's', loaded: true, exports: fake };

global.fetch = async (url, init) => {
  state.pushes.push({ url, messages: JSON.parse(init.body) });
  return { json: async () => ({ data: JSON.parse(init.body).map(() => ({ status: 'ok' })) }) };
};
const settle = () => new Promise((r) => setTimeout(r, 20));

const app = require('../src/app');
const rider = { Authorization: 'Bearer rider' };

beforeEach(reset);

// ---- Rider access ------------------------------------------------------------------
test('rider routes link the login and refuse non-riders', async () => {
  const me = await request(app).get('/api/rider/me').set(rider);
  assert.equal(me.status, 200);
  assert.equal(me.body.rider.id, DRIVER);
  assert.deepEqual(state.rpc[0], { fn: 'rider_claim', args: { p_user: RIDER_USER } });

  const customer = await request(app).get('/api/rider/me').set('Authorization', 'Bearer customer');
  assert.equal(customer.status, 403);
  assert.equal(customer.body.error.code, 'NOT_RIDER');
});

test('rider can only set available or offline', async () => {
  assert.equal((await request(app).patch('/api/rider/me/status').set(rider).send({ status: 'on_delivery' })).status, 400);
  const ok = await request(app).patch('/api/rider/me/status').set(rider).send({ status: 'offline' });
  assert.equal(ok.status, 200);
  assert.deepEqual(state.rpc.at(-1), { fn: 'rider_set_status', args: { p_user: RIDER_USER, p_status: 'offline' } });
});

test('rider order list is scoped to the rider and hides payment data', async () => {
  state.tables.orders = [{ id: ORDER, order_number: 1007, driver_id: DRIVER, order_items: [{ quantity: 2 }, { quantity: 3 }] }];
  const res = await request(app).get('/api/rider/orders').set(rider);
  assert.equal(res.status, 200);
  assert.equal(res.body.orders[0].reference, 'OSN-1007');
  assert.equal(res.body.orders[0].item_count, 5);
  const q = state.queries.find((x) => x.table === 'orders');
  assert.ok(q.calls.some((c) => c[0] === 'eq' && c[1][0] === 'driver_id' && c[1][1] === DRIVER));
  const columns = q.calls.find((c) => c[0] === 'select')[1][0];
  for (const hidden of ['payment', 'proof', 'delivery_code', 'total_amount']) assert.ok(!columns.includes(hidden), hidden);
});

// ---- Dispatch ------------------------------------------------------------------------
test('dispatch needs a receipt photo and total, stores it, and sends the code to the customer', async () => {
  state.tables.orders = [{ id: ORDER, driver_id: DRIVER, order_status: 'accepted_shopping' }];
  state.tables.order_delivery_codes = [{ order_id: ORDER, code: '4821' }];
  state.tables.push_tokens = [{ token: 'ExponentPushToken[cust]', user_id: CUSTOMER }];
  state.rpcResults.rider_dispatch = { id: ORDER, order_number: 1007, order_status: 'out_for_delivery', user_id: CUSTOMER, receipt_variance: -2.6 };

  const noPhoto = await request(app).post(`/api/rider/orders/${ORDER}/dispatch`).set(rider).field('final_goods_amount', '57.40');
  assert.equal(noPhoto.status, 400);
  const noTotal = await request(app).post(`/api/rider/orders/${ORDER}/dispatch`).set(rider).field('final_goods_amount', '').attach('receipt', JPG, 'r.jpg');
  assert.equal(noTotal.status, 400);
  const pdf = await request(app).post(`/api/rider/orders/${ORDER}/dispatch`).set(rider).field('final_goods_amount', '57.40').attach('receipt', PDF, 'r.jpg');
  assert.equal(pdf.status, 415);
  assert.equal(state.uploads.length, 0);

  const ok = await request(app).post(`/api/rider/orders/${ORDER}/dispatch`).set(rider)
    .field('final_goods_amount', '57,40').attach('receipt', JPG, 'receipt.jpg');
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.order.user_id, undefined);
  assert.equal(state.uploads[0].bucket, 'delivery-receipts');
  assert.match(state.uploads[0].p, new RegExp(`^${ORDER}/\\d+\\.jpg$`));
  const call = state.rpc.find((r) => r.fn === 'rider_dispatch');
  assert.equal(call.args.p_final_amount, 57.4);

  await settle();
  assert.equal(state.pushes.length, 1);
  assert.equal(state.pushes[0].messages[0].to, 'ExponentPushToken[cust]');
  assert.match(state.pushes[0].messages[0].body, /delivery code is 4821/);
});

test('dispatch of an already-dispatched order stores nothing', async () => {
  state.tables.orders = [{ id: ORDER, driver_id: DRIVER, order_status: 'out_for_delivery' }];
  const res = await request(app).post(`/api/rider/orders/${ORDER}/dispatch`).set(rider).field('final_goods_amount', '10').attach('receipt', JPG, 'r.jpg');
  assert.equal(res.status, 409);
  assert.equal(state.uploads.length, 0);
});

test('a failed dispatch removes the uploaded receipt', async () => {
  state.tables.orders = [{ id: ORDER, driver_id: DRIVER, order_status: 'accepted_shopping' }];
  state.rpcErrors.rider_dispatch = { message: 'INVALID_ORDER_STATE' };
  const res = await request(app).post(`/api/rider/orders/${ORDER}/dispatch`).set(rider).field('final_goods_amount', '10').attach('receipt', JPG, 'r.jpg');
  assert.equal(res.status, 409);
  assert.equal(state.removed.length, 1);
  assert.equal(state.removed[0], state.uploads[0].p);
});

// ---- Delivery confirmation -------------------------------------------------------------
test('wrong delivery code reports attempts left; lock is explained', async () => {
  assert.equal((await request(app).post(`/api/rider/orders/${ORDER}/confirm-delivery`).set(rider).send({ code: '12' })).status, 400);

  state.rpcResults.rider_confirm_delivery = { ok: false, locked: false, attempts_left: 3 };
  const wrong = await request(app).post(`/api/rider/orders/${ORDER}/confirm-delivery`).set(rider).send({ code: '1234' });
  assert.equal(wrong.status, 422);
  assert.equal(wrong.body.error.code, 'WRONG_DELIVERY_CODE');
  assert.equal(wrong.body.error.details.attempts_left, 3);

  state.rpcResults.rider_confirm_delivery = { ok: false, locked: true, attempts_left: 0 };
  const locked = await request(app).post(`/api/rider/orders/${ORDER}/confirm-delivery`).set(rider).send({ code: '1234' });
  assert.equal(locked.body.error.code, 'DELIVERY_CODE_LOCKED');
  assert.match(locked.body.error.message, /store manager/);
});

test('correct code delivers and notifies the customer', async () => {
  state.tables.push_tokens = [{ token: 'ExponentPushToken[cust]', user_id: CUSTOMER }];
  state.rpcResults.rider_confirm_delivery = { ok: true, id: ORDER, order_number: 1007, order_status: 'delivered', user_id: CUSTOMER };
  const res = await request(app).post(`/api/rider/orders/${ORDER}/confirm-delivery`).set(rider).send({ code: '4821' });
  assert.equal(res.status, 200);
  assert.equal(res.body.order.order_status, 'delivered');
  await settle();
  assert.match(state.pushes[0].messages[0].title, /Delivered/);
});

// ---- Admin notifications & override ------------------------------------------------------
test('assigning a rider notifies the customer and the rider', async () => {
  state.tables.drivers = [{ id: DRIVER, name: 'Rider One', user_id: RIDER_USER }];
  state.tables.push_tokens = [{ token: 'ExponentPushToken[cust]', user_id: CUSTOMER }, { token: 'ExponentPushToken[ride]', user_id: RIDER_USER }];
  state.rpcResults.admin_assign_driver = { id: ORDER, order_number: 1007, user_id: CUSTOMER, village_zone: 'north' };
  const res = await request(app).post(`/api/admin/orders/${ORDER}/assign-driver`).set('Authorization', 'Bearer admin').send({ driver_id: DRIVER });
  assert.equal(res.status, 200);
  await settle();
  const bodies = state.pushes.flatMap((p) => p.messages.map((m) => m.body));
  assert.ok(bodies.some((b) => /Rider One is shopping for OSN-1007/.test(b)), bodies.join(' | '));
  assert.ok(bodies.some((b) => /OSN-1007 · north/.test(b)), bodies.join(' | '));
});

test('admin can close a delivery with a reason', async () => {
  const admin = { Authorization: 'Bearer admin' };
  assert.equal((await request(app).post(`/api/admin/orders/${ORDER}/mark-delivered`).set(admin).send({})).status, 400);
  state.rpcResults.admin_mark_delivered = { id: ORDER, order_number: 1007, order_status: 'delivered', user_id: CUSTOMER };
  const ok = await request(app).post(`/api/admin/orders/${ORDER}/mark-delivered`).set(admin).send({ reason: 'Phoned customer, confirmed' });
  assert.equal(ok.status, 200);
  assert.equal(state.rpc.at(-1).args.p_reason, 'Phoned customer, confirmed');
});

test('a push failure never fails the action', async () => {
  const realFetch = global.fetch;
  global.fetch = async () => { throw new Error('network down'); };
  state.tables.push_tokens = [{ token: 'ExponentPushToken[cust]', user_id: CUSTOMER }];
  state.rpcResults.admin_verify_payment = { id: ORDER, order_number: 1007, user_id: CUSTOMER };
  const res = await request(app).post(`/api/admin/orders/${ORDER}/verify-payment`).set('Authorization', 'Bearer admin');
  assert.equal(res.status, 200);
  await settle();
  global.fetch = realFetch;
});

// ---- Device registration & customer tracking ---------------------------------------------
test('push token registration validates the token', async () => {
  const customer = { Authorization: 'Bearer customer' };
  assert.equal((await request(app).post('/api/me/push-token').set(customer).send({ token: 'abc' })).status, 400);
  const ok = await request(app).post('/api/me/push-token').set(customer).send({ token: 'ExponentPushToken[xyz]', platform: 'android' });
  assert.equal(ok.status, 204);
  assert.equal(state.upserts[0].row.user_id, CUSTOMER);
});

test('customer sees the delivery code only while the order is on the road', async () => {
  const customer = { Authorization: 'Bearer customer' };
  state.tables.order_delivery_codes = [{ order_id: ORDER, code: '4821' }];

  state.tables.orders = [{ id: ORDER, user_id: CUSTOMER, order_number: 1007, order_status: 'accepted_shopping' }];
  const shopping = await request(app).get(`/api/orders/${ORDER}`).set(customer);
  assert.equal(shopping.body.order.delivery_code, null);

  state.tables.orders = [{ id: ORDER, user_id: CUSTOMER, order_number: 1007, order_status: 'out_for_delivery', receipt_url: `${ORDER}/1.jpg` }];
  const onRoad = await request(app).get(`/api/orders/${ORDER}`).set(customer);
  assert.equal(onRoad.body.order.delivery_code, '4821');
  assert.equal(onRoad.body.order.receipt_signed_url, `https://signed/${ORDER}/1.jpg`);
});

test('customer order list shows references and item counts', async () => {
  state.tables.orders = [{ id: ORDER, user_id: CUSTOMER, order_number: 1007, order_items: [{ quantity: 4 }] }];
  const res = await request(app).get('/api/orders').set('Authorization', 'Bearer customer');
  assert.equal(res.status, 200);
  assert.equal(res.body.orders[0].reference, 'OSN-1007');
  assert.equal(res.body.orders[0].item_count, 4);
});
