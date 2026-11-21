const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const request = require('supertest');

process.env.SUPABASE_URL = 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
process.env.PHOTO_RETENTION_JOB = 'off';

const ADMIN = 'aaaaaaaa-1111-4111-8111-111111111111';
const CUSTOMER = 'cccccccc-2222-4222-8222-222222222222';

// ---- Fake Supabase: tables filtered by eq(), rpc and auth calls recorded --------
const state = {};
function from(table) {
  const filters = [];
  const rows = () => (state.tables[table] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v));
  const b = {
    select: () => b,
    eq: (col, val) => { filters.push([col, val]); return b; },
    maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve) => resolve({ data: rows(), error: null }),
  };
  return b;
}
const fake = {
  auth: {
    getUser: async (token) => {
      const id = { admin: ADMIN, customer: CUSTOMER }[token];
      return id ? { data: { user: { id } }, error: null } : { data: { user: null }, error: { message: 'bad' } };
    },
    admin: { deleteUser: async (id) => { state.calls.push(['deleteUser', id]); return { data: null, error: null }; } },
  },
  from,
  rpc: async (fn, args) => {
    state.calls.push([fn, args]);
    if (state.rpcError?.[fn]) return { data: null, error: { message: state.rpcError[fn] } };
    return { data: fn === 'account_deletion_photos' ? [] : 1, error: null };
  },
  storage: { from: () => ({ remove: async (names) => ({ data: names.map((name) => ({ name })), error: null }) }) },
};
require.cache[path.resolve(__dirname, '../src/lib/supabase.js')] = { id: 's', filename: 's', loaded: true, exports: fake };
const app = require('../src/app');

beforeEach(() => Object.assign(state, {
  calls: [],
  rpcError: null,
  tables: {
    users: [
      { id: ADMIN, name: 'Store Manager', phone: '+264852303030', role: 'admin' },
      { id: CUSTOMER, name: 'Maria', phone: '+264812345678', address: 'Plot 5', village_zone: 'north', role: 'customer', created_at: '2026-09-01T10:00:00Z' },
    ],
    orders: [
      { user_id: CUSTOMER, order_status: 'delivered', created_at: '2026-10-01T10:00:00Z' },
      { user_id: CUSTOMER, order_status: 'out_for_delivery', created_at: '2026-10-16T10:00:00Z' },
    ],
    drivers: [],
  },
}));

const admin = { Authorization: 'Bearer admin' };
const names = () => state.calls.map((c) => c[0]);

test('only admins can look up or delete customers', async () => {
  const customer = { Authorization: 'Bearer customer' };
  assert.equal((await request(app).get('/api/admin/customers?phone=0812345678').set(customer)).status, 403);
  assert.equal((await request(app).delete(`/api/admin/customers/${CUSTOMER}`).set(customer).send({ reason: 'Asked' })).status, 403);
  assert.deepEqual(state.calls, []);
});

test('finds a customer by the number as people say it, with their order counts', async () => {
  for (const phone of ['081 234 5678', '264812345678', '+264812345678']) {
    const res = await request(app).get('/api/admin/customers').query({ phone }).set(admin);
    assert.equal(res.status, 200, phone);
    assert.equal(res.body.customer.id, CUSTOMER);
  }
  const { body } = await request(app).get('/api/admin/customers?phone=0812345678').set(admin);
  assert.equal(body.customer.orders, 2);
  assert.equal(body.customer.open_orders, 1);
  assert.equal(body.customer.last_order_at, '2026-10-16T10:00:00Z');
  assert.equal(body.customer.is_rider, false);
});

test('unknown or malformed numbers are reported clearly', async () => {
  const missing = await request(app).get('/api/admin/customers?phone=0819999999').set(admin);
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'CUSTOMER_NOT_FOUND');
  assert.equal((await request(app).get('/api/admin/customers?phone=12345').set(admin)).status, 400);
});

test('deletion needs a reason, is checked and audited first, then runs the full deletion', async () => {
  assert.equal((await request(app).delete(`/api/admin/customers/${CUSTOMER}`).set(admin).send({})).status, 400);
  assert.deepEqual(state.calls, []);

  const res = await request(app).delete(`/api/admin/customers/${CUSTOMER}`).set(admin).send({ reason: 'Customer phoned; phone lost' });
  assert.equal(res.status, 204);
  assert.deepEqual(names(), ['admin_begin_customer_deletion', 'account_deletion_photos', 'anonymise_customer_orders', 'deleteUser']);
  assert.deepEqual(state.calls[0][1], { p_admin: ADMIN, p_user: CUSTOMER, p_reason: 'Customer phoned; phone lost' });
  assert.equal(state.calls[2][1].p_reason, 'admin_request');
});

test('a refused deletion speaks to the admin and changes nothing', async () => {
  state.rpcError = { admin_begin_customer_deletion: 'OPEN_ORDERS' };
  const res = await request(app).delete(`/api/admin/customers/${CUSTOMER}`).set(admin).send({ reason: 'Customer phoned' });
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /Deliver or cancel it first/);
  assert.deepEqual(names(), ['admin_begin_customer_deletion']);
});
