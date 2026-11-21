const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const request = require('supertest');

process.env.SUPABASE_URL = 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';
process.env.PRIVACY_URL = 'https://example.com/privacy';
process.env.SUPPORT_EMAIL = 'help@example.com';
process.env.PHOTO_RETENTION_JOB = 'off';

const USER = '11111111-1111-4111-8111-111111111111';
const state = {};
const fake = {
  auth: {
    getUser: async (token) => (token === 'customer'
      ? { data: { user: { id: USER, phone: '264810000003' } }, error: null }
      : { data: null, error: new Error('bad token') }),
    admin: {
      deleteUser: async (id) => {
        state.calls.push(['deleteUser', id]);
        return { data: null, error: state.deleteUserError };
      },
    },
  },
  rpc: async (fn, args) => {
    state.calls.push([fn, args]);
    if (state.rpcError?.[fn]) return { data: null, error: { message: state.rpcError[fn] } };
    if (fn === 'account_deletion_photos') return { data: state.photos, error: null };
    return { data: 1, error: null };
  },
  storage: {
    from: (bucket) => ({
      remove: async (names) => {
        state.calls.push(['remove', bucket, names]);
        if (state.removeError) return { data: null, error: state.removeError };
        return { data: names.map((name) => ({ name })), error: null };
      },
    }),
  },
};
require.cache[path.resolve(__dirname, '../src/lib/supabase.js')] = { id: 's', filename: 's', loaded: true, exports: fake };
const app = require('../src/app');

beforeEach(() => Object.assign(state, { calls: [], photos: [], rpcError: null, removeError: null, deleteUserError: null }));

const customer = { Authorization: 'Bearer customer' };
const names = () => state.calls.map((c) => c[0]);

test('deletion needs a signed-in user and an explicit confirmation', async () => {
  assert.equal((await request(app).delete('/api/me').send({ confirm: 'DELETE' })).status, 401);
  const res = await request(app).delete('/api/me').set(customer).send({});
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'CONFIRMATION_REQUIRED');
  assert.deepEqual(state.calls, []);
});

test('deletes photos, then anonymises orders, then removes the login', async () => {
  state.photos = [
    { bucket_id: 'payment-proofs', name: `${USER}/o1/1.png` },
    { bucket_id: 'delivery-receipts', name: 'o1/1.jpg' },
  ];
  const res = await request(app).delete('/api/me').set(customer).send({ confirm: 'DELETE' });
  assert.equal(res.status, 204);
  assert.deepEqual(names(), ['account_deletion_photos', 'remove', 'remove', 'anonymise_customer_orders', 'deleteUser']);
  assert.deepEqual(state.calls[1], ['remove', 'payment-proofs', [`${USER}/o1/1.png`]]);
  assert.deepEqual(state.calls[3][1], { p_user: USER, p_photos_deleted: 2, p_reason: 'customer_request' });
  assert.deepEqual(state.calls[4], ['deleteUser', USER]);
});

test('an open order stops deletion before anything is removed', async () => {
  state.rpcError = { account_deletion_photos: 'OPEN_ORDERS' };
  const res = await request(app).delete('/api/me').set(customer).send({ confirm: 'DELETE' });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'OPEN_ORDERS');
  assert.deepEqual(names(), ['account_deletion_photos']);
});

test('riders are sent to the operator', async () => {
  state.rpcError = { account_deletion_photos: 'RIDER_ACCOUNT' };
  const res = await request(app).delete('/api/me').set(customer).send({ confirm: 'DELETE' });
  assert.equal(res.status, 409);
  assert.equal(res.body.error.code, 'RIDER_ACCOUNT');
});

test('a Storage failure stops before the orders or login change', async () => {
  state.photos = [{ bucket_id: 'payment-proofs', name: `${USER}/o1/1.png` }];
  state.removeError = new Error('storage unavailable');
  const res = await request(app).delete('/api/me').set(customer).send({ confirm: 'DELETE' });
  assert.equal(res.status, 500);
  assert.deepEqual(names(), ['account_deletion_photos', 'remove']);
});

test('the privacy link redirects to the published notice', async () => {
  const res = await request(app).get('/privacy');
  assert.equal(res.status, 302);
  assert.equal(res.headers.location, 'https://example.com/privacy');
});

test('the public deletion page explains both routes and needs no sign-in', async () => {
  const res = await request(app).get('/account-deletion');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /html/);
  assert.match(res.text, /Delete my account/);
  assert.match(res.text, /help@example\.com/);
  assert.match(res.text, /Kept:/);
});
