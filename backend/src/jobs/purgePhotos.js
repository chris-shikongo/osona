// Deletes payment screenshots and till-slip photos older than the retention
// period (privacy notice: 12 months). Order amounts and history are kept.
const config = require('../config');
const supabase = require('../lib/supabase');

const BUCKETS = ['payment-proofs', 'delivery-receipts'];

function cutoffDate(now, months) {
  const d = new Date(now);
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
}

/**
 * @returns {Promise<{cutoff: string, deleted: number, orders: number}>}
 */
async function purgePhotos({ months = config.retention.photoMonths, batchSize = 100, maxBatches = 50, now = new Date() } = {}) {
  const cutoff = cutoffDate(now, months).toISOString();
  let deletedTotal = 0;
  let ordersTotal = 0;

  for (let batch = 0; batch < maxBatches; batch++) {
    const { data: due, error } = await supabase.rpc('photos_due_for_deletion', { p_cutoff: cutoff, p_limit: batchSize });
    if (error) throw error;
    if (!due?.length) break;

    const deleted = [];
    for (const bucket of BUCKETS) {
      const names = due.filter((d) => d.bucket_id === bucket).map((d) => d.name);
      if (!names.length) continue;
      const { data: removed, error: removeError } = await supabase.storage.from(bucket).remove(names);
      if (removeError) throw removeError;
      // Record only what Storage confirms it removed.
      for (const obj of removed ?? []) deleted.push({ bucket_id: bucket, name: obj.name });
    }
    if (!deleted.length) break; // nothing removable; avoid looping on the same batch

    const { data: orders, error: markError } = await supabase.rpc('mark_photos_purged', { p_cutoff: cutoff, p_deleted: deleted });
    if (markError) throw markError;

    deletedTotal += deleted.length;
    ordersTotal += orders ?? 0;
    if (due.length < batchSize) break;
  }

  return { cutoff, deleted: deletedTotal, orders: ordersTotal };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Runs the purge shortly after start-up and then once a day. Returns a stop function. */
function scheduleDailyPurge({ firstRunMs = 60 * 1000 } = {}) {
  const run = () => purgePhotos()
    .then((r) => console.log(`[retention] deleted ${r.deleted} photo(s) older than ${r.cutoff} from ${r.orders} order(s)`))
    .catch((err) => console.error('[retention] photo purge failed:', err.message));
  const first = setTimeout(run, firstRunMs);
  const daily = setInterval(run, DAY_MS);
  first.unref?.();
  daily.unref?.();
  return () => { clearTimeout(first); clearInterval(daily); };
}

module.exports = { purgePhotos, scheduleDailyPurge, cutoffDate };
