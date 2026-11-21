const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const request = require('supertest');

process.env.SUPABASE_URL = 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';

// ---- In-memory stand-in for the Supabase client -------------------------------
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ORDER = '33333333-3333-4333-8333-333333333333';
const PRODUCT = '44444444-4444-4444-8444-444444444444';

const state = { orders: [], uploads: [], removed: [], rpcCalls: [], rpcError: null };

function query(table) {
  const filters = [];
  let patch = null;
  const rows = () => state[table].filter((r) => filters.every((f) => f(r)));
  const builder = {
    select: () => builder,
    update: (p) => { patch = p; return builder; },
    eq: (col, val) => { filters.push((r) => r[col] === val); return builder; },
    in: (col, vals) => { filters.push((r) => vals.includes(r[col])); return builder; },
    maybeSingle: async () => {
      const row = rows()[0];
      if (row && patch) Object.assign(row, patch);
      return { data: row ? { ...row } : null, error: null };
    },
  };
  return builder;
}

const fakeSupabase = {
  auth: {
    getUser: async (token) =>
      token === 'good-token' ? { data: { user: { id: USER, phone: '264811234567' } }, error: null }
        : { data: { user: null }, error: { message: 'invalid' } },
  },
  rpc: async (fn, args) => {
    state.rpcCalls.push({ fn, args });
    if (state.rpcError) return { data: null, error: state.rpcError };
    return { data: { id: ORDER, reference: 'OSN-1001', goods_estimate: 35.98, delivery_fee: 20, total_amount: 55.98 }, error: null };
  },
  from: (table) => query(table),
  storage: {
    from: () => ({
      upload: async (p, buf, opts) => { state.uploads.push({ p, size: buf.length, ...opts }); return { error: null }; },
      remove: async (paths) => { state.removed.push(...paths); return { error: null }; },
      createSignedUrl: async (p) => ({ data: { signedUrl: `https://signed/${p}` } }),
    }),
  },
};

require.cache[path.resolve(__dirname, '../src/lib/supabase.js')] = {
  id: 'supabase', filename: 'supabase', loaded: true, exports: fakeSupabase,
};
const app = require('../src/app');

const auth = { Authorization: 'Bearer good-token' };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)]);

beforeEach(() => {
  state.orders = [
    { id: ORDER, user_id: USER, order_number: 1001, payment_status: 'awaiting_proof', order_status: 'pending_payment_verification', total_amount: 55.98 },
  ];
  state.uploads = []; state.removed = []; state.rpcCalls = []; state.rpcError = null;
});

// ---- Tests ---------------------------------------------------------------------
test('rejects requests without a valid token', async () => {
  const res = await request(app).post('/api/orders').send({});
  assert.equal(res.status, 401);
  const bad = await request(app).post('/api/orders').set('Authorization', 'Bearer nope').send({});
  assert.equal(bad.status, 401);
});

test('creates an order and never forwards client-sent prices', async () => {
  const res = await request(app).post('/api/orders').set(auth).send({
    items: [{ product_id: PRODUCT, quantity: 2, price: 0.01 }],
    payment_method: 'fnb_ewallet',
    total_amount: 1,
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.order.reference, 'OSN-1001');
  const { args } = state.rpcCalls[0];
  assert.deepEqual(args.p_items, [{ product_id: PRODUCT, quantity: 2 }]);
  assert.equal(args.p_user_id, USER);
  assert.equal('total_amount' in args, false);
});

test('validates the cart', async () => {
  const cases = [
    { items: [], payment_method: 'eft' },
    { items: [{ product_id: PRODUCT, quantity: 0 }], payment_method: 'eft' },
    { items: [{ product_id: 'x', quantity: 1 }], payment_method: 'eft' },
    { items: [{ product_id: PRODUCT, quantity: 1 }], payment_method: 'cash' },
    { items: [{ product_id: PRODUCT, quantity: 1 }, { product_id: PRODUCT, quantity: 2 }], payment_method: 'eft' },
  ];
  for (const body of cases) {
    const res = await request(app).post('/api/orders').set(auth).send(body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  }
  assert.equal(state.rpcCalls.length, 0);
});

test('maps database business errors to friendly responses', async () => {
  state.rpcError = { message: 'ITEM_UNAVAILABLE', details: `["${PRODUCT}"]` };
  const res = await request(app).post('/api/orders').set(auth).send({ items: [{ product_id: PRODUCT, quantity: 1 }], payment_method: 'eft' });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'ITEM_UNAVAILABLE');
  assert.deepEqual(res.body.error.details, [PRODUCT]);
});

test('accepts an image proof and moves payment to pending verification', async () => {
  const res = await request(app).post(`/api/orders/${ORDER}/payment-proof`).set(auth)
    .field('payment_reference', 'EW 12345')
    .attach('proof', PNG, { filename: 'whatever.jpg', contentType: 'image/jpeg' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.order.payment_status, 'pending_verification');
  assert.equal(res.body.order.payment_reference, 'EW 12345');
  assert.equal(state.uploads.length, 1);
  assert.equal(state.uploads[0].contentType, 'image/png'); // sniffed, not the declared type
  assert.match(state.uploads[0].p, new RegExp(`^${USER}/${ORDER}/\\d+\\.png$`));
});

test('accepts a reference number alone', async () => {
  const res = await request(app).post(`/api/orders/${ORDER}/payment-proof`).set(auth).field('payment_reference', 'FNB-998877');
  assert.equal(res.status, 200);
  assert.equal(state.uploads.length, 0);
});

test('rejects missing proof, unsupported files, other users and double submission', async () => {
  const none = await request(app).post(`/api/orders/${ORDER}/payment-proof`).set(auth).field('payment_reference', '');
  assert.equal(none.status, 400);
  assert.equal(none.body.error.code, 'PROOF_REQUIRED');

  const exe = await request(app).post(`/api/orders/${ORDER}/payment-proof`).set(auth)
    .attach('proof', Buffer.from('MZ this is not an image at all'), { filename: 'proof.png', contentType: 'image/png' });
  assert.equal(exe.status, 415);

  state.orders[0].user_id = OTHER;
  const foreign = await request(app).post(`/api/orders/${ORDER}/payment-proof`).set(auth).field('payment_reference', 'X1');
  assert.equal(foreign.status, 404);

  state.orders[0].user_id = USER;
  state.orders[0].payment_status = 'verified';
  const twice = await request(app).post(`/api/orders/${ORDER}/payment-proof`).set(auth).field('payment_reference', 'X1');
  assert.equal(twice.status, 409);
  assert.equal(state.uploads.length, 0);
});

test('rejects files larger than 5 MB', async () => {
  const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
  const res = await request(app).post(`/api/orders/${ORDER}/payment-proof`).set(auth)
    .attach('proof', big, { filename: 'big.png', contentType: 'image/png' });
  assert.equal(res.status, 413);
});

test('returns order detail with signed proof URL', async () => {
  state.orders[0].proof_of_payment_url = `${USER}/${ORDER}/1.png`;
  const res = await request(app).get(`/api/orders/${ORDER}`).set(auth);
  assert.equal(res.status, 200);
  assert.equal(res.body.order.reference, 'OSN-1001');
  assert.equal(res.body.order.proof_of_payment_signed_url, `https://signed/${USER}/${ORDER}/1.png`);
});
