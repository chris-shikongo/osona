const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.SUPABASE_URL = 'http://localhost';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test';

const state = {};
const fake = {
  rpc: async (fn, args) => {
    state.rpc.push({ fn, args });
    if (fn === 'photos_due_for_deletion') return { data: state.batches.shift() ?? [], error: null };
    if (fn === 'mark_photos_purged') return { data: state.markResult ?? 1, error: null };
    return { data: null, error: null };
  },
  storage: {
    from: (bucket) => ({
      remove: async (names) => {
        state.removed.push({ bucket, names });
        if (state.removeError) return { data: null, error: state.removeError };
        const confirmed = names.filter((n) => !state.missing.includes(n));
        return { data: confirmed.map((name) => ({ name })), error: null };
      },
    }),
  },
};
require.cache[path.resolve(__dirname, '../src/lib/supabase.js')] = { id: 's', filename: 's', loaded: true, exports: fake };
const { purgePhotos, cutoffDate } = require('../src/jobs/purgePhotos');

beforeEach(() => Object.assign(state, { rpc: [], removed: [], batches: [], missing: [], removeError: null, markResult: 1 }));

const proof = (n) => ({ bucket_id: 'payment-proofs', name: `u/o${n}/1.png` });
const receipt = (n) => ({ bucket_id: 'delivery-receipts', name: `o${n}/1.jpg` });

test('cut-off is 12 months before now', async () => {
  assert.equal(cutoffDate(new Date('2026-10-16T08:00:00Z'), 12).toISOString(), '2025-10-16T08:00:00.000Z');
  await purgePhotos({ now: new Date('2026-10-16T08:00:00Z') });
  assert.equal(state.rpc[0].args.p_cutoff, '2025-10-16T08:00:00.000Z');
});

test('deletes files per bucket, then clears the order links', async () => {
  state.batches = [[proof(1), receipt(1), proof(2)]];
  state.markResult = 2;
  const result = await purgePhotos({ batchSize: 100 });
  assert.deepEqual(state.removed, [
    { bucket: 'payment-proofs', names: ['u/o1/1.png', 'u/o2/1.png'] },
    { bucket: 'delivery-receipts', names: ['o1/1.jpg'] },
  ]);
  const mark = state.rpc.find((r) => r.fn === 'mark_photos_purged');
  assert.equal(mark.args.p_deleted.length, 3);
  assert.deepEqual(result, { cutoff: mark.args.p_cutoff, deleted: 3, orders: 2 });
});

test('only files Storage confirms as removed are marked', async () => {
  state.batches = [[proof(1), proof(2)]];
  state.missing = ['u/o2/1.png'];
  await purgePhotos();
  const mark = state.rpc.find((r) => r.fn === 'mark_photos_purged');
  assert.deepEqual(mark.args.p_deleted, [{ bucket_id: 'payment-proofs', name: 'u/o1/1.png' }]);
});

test('a Storage failure stops the run before any order is changed', async () => {
  state.batches = [[proof(1)]];
  state.removeError = new Error('storage unavailable');
  await assert.rejects(purgePhotos(), /storage unavailable/);
  assert.equal(state.rpc.some((r) => r.fn === 'mark_photos_purged'), false);
});

test('works through full batches until none are left', async () => {
  state.batches = [[proof(1), proof(2)], [proof(3), proof(4)], [proof(5)]];
  const result = await purgePhotos({ batchSize: 2 });
  assert.equal(result.deleted, 5);
  assert.equal(state.rpc.filter((r) => r.fn === 'photos_due_for_deletion').length, 3);
});

test('nothing due means nothing deleted', async () => {
  const result = await purgePhotos();
  assert.equal(result.deleted, 0);
  assert.equal(state.removed.length, 0);
});
