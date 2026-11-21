const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.SUPABASE_URL = 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';

const state = {};
const fake = {
  auth: {
    admin: {
      deleteUser: async (id) => {
        state.calls.push(['deleteUser', id]);
        return { data: null, error: state.failUser === id ? new Error('auth unavailable') : null };
      },
    },
  },
  rpc: async (fn, args) => {
    state.calls.push([fn, args]);
    if (fn === 'inactive_customer_accounts') {
      // Like the database: deleted accounts drop out of the next listing.
      const deleted = new Set(state.calls.filter((c) => c[0] === 'deleteUser' && c[1] !== state.failUser).map((c) => c[1]));
      return { data: state.inactive.filter((id) => !deleted.has(id)).slice(0, args.p_limit).map((user_id) => ({ user_id })), error: null };
    }
    if (fn === 'account_deletion_photos') return { data: [{ bucket_id: 'payment-proofs', name: `${args.p_user}/o/1.png` }], error: null };
    return { data: 1, error: null };
  },
  storage: {
    from: (bucket) => ({
      remove: async (names) => {
        state.calls.push(['remove', bucket, names]);
        return { data: names.map((name) => ({ name })), error: null };
      },
    }),
  },
};
require.cache[path.resolve(__dirname, '../src/lib/supabase.js')] = { id: 's', filename: 's', loaded: true, exports: fake };
const { deleteInactiveAccounts } = require('../src/jobs/deleteInactiveAccounts');

beforeEach(() => Object.assign(state, { calls: [], inactive: [], failUser: null }));
const deletedUsers = () => state.calls.filter((c) => c[0] === 'deleteUser').map((c) => c[1]);

test('cut-off is 12 months before now', async () => {
  const result = await deleteInactiveAccounts({ now: new Date('2026-10-17T08:00:00Z') });
  assert.equal(result.cutoff, '2025-10-17T08:00:00.000Z');
  assert.equal(state.calls[0][1].p_cutoff, '2025-10-17T08:00:00.000Z');
  assert.equal(result.deleted, 0);
});

test('each inactive account goes through the full deletion, logged as inactive', async () => {
  state.inactive = ['u1', 'u2'];
  const result = await deleteInactiveAccounts();
  assert.deepEqual(result, { cutoff: result.cutoff, deleted: 2, failed: 0 });
  assert.deepEqual(deletedUsers(), ['u1', 'u2']);
  const anon = state.calls.filter((c) => c[0] === 'anonymise_customer_orders');
  assert.deepEqual(anon.map((c) => c[1].p_reason), ['inactive', 'inactive']);
  assert.ok(state.calls.some((c) => c[0] === 'remove' && c[2][0] === 'u1/o/1.png'), 'photos deleted');
});

test('one failure does not stop the others, and is not retried in the same run', async () => {
  state.inactive = ['u1', 'u2', 'u3'];
  state.failUser = 'u2';
  const result = await deleteInactiveAccounts({ batchSize: 2 });
  assert.equal(result.deleted, 2);
  assert.equal(result.failed, 1);
  assert.equal(deletedUsers().filter((id) => id === 'u2').length, 1);
});

test('works through full batches until none are left', async () => {
  state.inactive = ['u1', 'u2', 'u3', 'u4', 'u5'];
  const result = await deleteInactiveAccounts({ batchSize: 2 });
  assert.equal(result.deleted, 5);
});
