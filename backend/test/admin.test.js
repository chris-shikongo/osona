const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const request = require('supertest');

process.env.SUPABASE_URL = 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';

const ADMIN = 'aaaaaaaa-1111-4111-8111-111111111111';
const CUSTOMER = 'cccccccc-2222-4222-8222-222222222222';
const ORDER = '33333333-3333-4333-8333-333333333333';
const DRIVER = '44444444-4444-4444-8444-444444444444';

// ---- Fake Supabase: records every query-builder call and rpc ---------------------
const state = { rpc: [], queries: [], rpcResult: null, rpcError: null, tableData: {} };

function builder(table) {
  const q = { table, calls: [] };
  state.queries.push(q);
  const b = new Proxy({}, {
    get(_t, prop) {
      if (prop === 'then') {
        const rows = state.tableData[table] ?? [];
        return (resolve) => resolve({ data: rows, error: null, count: rows.length });
      }
      if (prop === 'maybeSingle') {
        return async () => {
          if (table === 'users') {
            const id = q.calls.find((c) => c[0] === 'eq' && c[1][0] === 'id')?.[1][1];
            const role = id === ADMIN ? 'admin' : 'customer';
            return { data: { id, name: 'Test', role }, error: null };
          }
          return { data: (state.tableData[table] ?? [])[0] ?? null, error: null };
        };
      }
      return (...args) => { q.calls.push([prop, args]); return b; };
    },
  });
  return b;
}

const fake = {
  auth: {
    getUser: async (token) => {
      const id = { admin: ADMIN, customer: CUSTOMER }[token];
      return id ? { data: { user: { id } }, error: null } : { data: { user: null }, error: { message: 'bad' } };
    },
  },
  from: (table) => builder(table),
  rpc: async (fn, args) => {
    state.rpc.push({ fn, args });
    return state.rpcError ? { data: null, error: state.rpcError } : { data: state.rpcResult ?? { ok: true }, error: null };
  },
  storage: { from: () => ({ createSignedUrl: async (p) => ({ data: { signedUrl: `https://signed/${p}` } }) }) },
};
require.cache[path.resolve(__dirname, '../src/lib/supabase.js')] = { id: 's', filename: 's', loaded: true, exports: fake };
const app = require('../src/app');
const { parsePriceList } = require('../src/lib/priceList');

const admin = { Authorization: 'Bearer admin' };
const callsOn = (table) => state.queries.filter((q) => q.table === table).flatMap((q) => q.calls);

beforeEach(() => {
  Object.assign(state, { rpc: [], queries: [], rpcResult: null, rpcError: null, tableData: {} });
});

// ---- Access control -------------------------------------------------------------
test('admin routes require a signed-in admin', async () => {
  assert.equal((await request(app).get('/api/admin/me')).status, 401);
  const customer = await request(app).get('/api/admin/me').set('Authorization', 'Bearer customer');
  assert.equal(customer.status, 403);
  assert.equal(customer.body.error.code, 'NOT_ADMIN');
  const ok = await request(app).get('/api/admin/me').set(admin);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.admin.id, ADMIN);
});

// ---- Payment decisions -----------------------------------------------------------
test('verify payment passes the acting admin to the database', async () => {
  state.rpcResult = { id: ORDER, payment_status: 'verified' };
  const res = await request(app).post(`/api/admin/orders/${ORDER}/verify-payment`).set(admin);
  assert.equal(res.status, 200);
  assert.deepEqual(state.rpc[0], { fn: 'admin_verify_payment', args: { p_admin: ADMIN, p_order: ORDER } });
});

test('self-approval and state errors are explained', async () => {
  state.rpcError = { message: 'SELF_APPROVAL' };
  const res = await request(app).post(`/api/admin/orders/${ORDER}/verify-payment`).set(admin);
  assert.equal(res.status, 409);
  assert.match(res.body.error.message, /another admin/);
});

test('reject and cancel require a reason', async () => {
  for (const action of ['reject-payment', 'cancel']) {
    const res = await request(app).post(`/api/admin/orders/${ORDER}/${action}`).set(admin).send({ reason: ' ' });
    assert.equal(res.status, 400, action);
  }
  assert.equal(state.rpc.length, 0);
  const ok = await request(app).post(`/api/admin/orders/${ORDER}/reject-payment`).set(admin).send({ reason: 'Amount does not match' });
  assert.equal(ok.status, 200);
  assert.equal(state.rpc[0].args.p_reason, 'Amount does not match');
});

test('assign rider validates ids', async () => {
  assert.equal((await request(app).post(`/api/admin/orders/${ORDER}/assign-driver`).set(admin).send({ driver_id: 'x' })).status, 400);
  assert.equal((await request(app).post('/api/admin/orders/not-a-uuid/verify-payment').set(admin)).status, 400);
  const ok = await request(app).post(`/api/admin/orders/${ORDER}/assign-driver`).set(admin).send({ driver_id: DRIVER });
  assert.equal(ok.status, 200);
  assert.deepEqual(state.rpc[0].args, { p_admin: ADMIN, p_order: ORDER, p_driver: DRIVER });
});

// ---- Order lists -----------------------------------------------------------------
test('payment queue lists submitted proofs oldest first', async () => {
  state.tableData.orders = [{ id: ORDER, order_number: 1001 }];
  const res = await request(app).get('/api/admin/orders?view=payments').set(admin);
  assert.equal(res.status, 200);
  assert.equal(res.body.orders[0].reference, 'OSN-1001');
  const calls = callsOn('orders');
  assert.deepEqual(calls.find((c) => c[0] === 'eq')[1], ['payment_status', 'pending_verification']);
  assert.deepEqual(calls.find((c) => c[0] === 'order')[1], ['created_at', { ascending: true }]);
});

test('order search accepts OSN-1001 and rejects other text', async () => {
  await request(app).get('/api/admin/orders?view=all&q=osn-1001').set(admin);
  assert.ok(callsOn('orders').some((c) => c[0] === 'eq' && c[1][0] === 'order_number' && c[1][1] === 1001));
  assert.equal((await request(app).get('/api/admin/orders?view=all&q=maria').set(admin)).status, 400);
});

// ---- Riders ----------------------------------------------------------------------
test('rider creation validates the phone and reports duplicates', async () => {
  const bad = await request(app).post('/api/admin/drivers').set(admin).send({ name: 'Rider', phone: '0811234567' });
  assert.equal(bad.status, 400);
  const ok = await request(app).post('/api/admin/drivers').set(admin).send({ name: 'Rider One', phone: '+264811234567' });
  assert.equal(ok.status, 201);
  assert.equal(state.rpc[0].args.p_data.vehicle_type, 'scooter');
  state.rpcError = { code: '23505', message: 'duplicate key' };
  const dup = await request(app).post('/api/admin/drivers').set(admin).send({ name: 'Rider One', phone: '+264811234567' });
  assert.equal(dup.status, 409);
});

test('rider list shows open deliveries per rider', async () => {
  state.tableData.drivers = [{ id: DRIVER, name: 'Rider One' }];
  state.tableData.orders = [{ driver_id: DRIVER }, { driver_id: DRIVER }];
  const res = await request(app).get('/api/admin/drivers').set(admin);
  assert.equal(res.body.drivers[0].open_orders, 2);
});

// ---- Catalogue -------------------------------------------------------------------
test('product edit requires at least one field', async () => {
  assert.equal((await request(app).patch(`/api/admin/products/${ORDER}`).set(admin).send({})).status, 400);
  const ok = await request(app).patch(`/api/admin/products/${ORDER}`).set(admin).send({ price: 18.5, in_stock: false });
  assert.equal(ok.status, 200);
  assert.deepEqual(state.rpc[0].args.p_data, { price: 18.5, in_stock: false });
});

test('price list import: invalid rows block the whole file', async () => {
  const csv = 'SKU,Item Name,Category,Price,In Stock\nA1,Bread,Bakery,abc,yes\nA2,Milk,Groceries,21.00,maybe\n';
  const res = await request(app).post('/api/admin/products/import').set(admin).attach('file', Buffer.from(csv), 'prices.csv');
  assert.equal(res.status, 422);
  assert.equal(res.body.error.details.length, 2);
  assert.equal(res.body.error.details[0].row, 2);
  assert.equal(state.rpc.length, 0);
});

test('price list import: valid file is sent to the database', async () => {
  state.rpcResult = { ok: true, inserted: 1, updated: 1, price_changes: 1 };
  const csv = 'sku,name,category,price\nA1,"Bread, brown 700g",Bakery,N$ 17.99\nA2,Milk,groceries,21\n';
  const res = await request(app).post('/api/admin/products/import').set(admin).attach('file', Buffer.from(csv), 'prices.csv');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(state.rpc[0].fn, 'admin_import_products');
  assert.deepEqual(state.rpc[0].args.p_rows[0], { sku: 'A1', name: 'Bread, brown 700g', category: 'Bakery', price: 17.99, in_stock: true, image_url: null });

  state.rpcResult = { ok: false, errors: [{ row: 2, sku: 'A1', error: 'Unknown category "Bakry"' }] };
  const rejected = await request(app).post('/api/admin/products/import').set(admin).attach('file', Buffer.from(csv), 'prices.csv');
  assert.equal(rejected.status, 422);
  assert.match(rejected.body.error.message, /Nothing was changed/);
});

test('price list parser handles Excel exports', () => {
  const semicolon = '﻿Code;Description;Department;Selling Price;Stock\r\nX1;Maize Meal 10kg;Groceries;89,99;no\r\n';
  const { rows, errors } = parsePriceList(semicolon);
  assert.deepEqual(errors, []);
  assert.deepEqual(rows[0], { sku: 'X1', name: 'Maize Meal 10kg', category: 'Groceries', price: 89.99, in_stock: false, image_url: null });

  const missing = parsePriceList('sku,name,price\nA,B,1\n');
  assert.match(missing.errors[0].error, /Missing column\(s\): category/);

  const quoted = parsePriceList('sku,name,category,price\nQ1,"Say ""cheese"" slices",Groceries,12.5\n');
  assert.equal(quoted.rows[0].name, 'Say "cheese" slices');
});

// ---- Reports ---------------------------------------------------------------------
test('daily report defaults to today in Namibia and validates dates', async () => {
  state.rpcResult = { orders_total: 3 };
  const res = await request(app).get('/api/admin/reports/daily').set(admin);
  assert.equal(res.status, 200);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Windhoek' }).format(new Date());
  assert.equal(state.rpc[0].args.p_date, today);
  assert.equal((await request(app).get('/api/admin/reports/daily?date=16/10/2026').set(admin)).status, 400);
});
