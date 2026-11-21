// Deletes customer accounts with no order in the retention period (privacy
// notice: account details are kept 12 months after the last order). Uses the
// same steps as "Delete my account" in the app; order amounts are kept.
const config = require('../config');
const supabase = require('../lib/supabase');
const { deleteCustomerAccount } = require('../lib/accountDeletion');
const { cutoffDate } = require('./purgePhotos');

/**
 * @returns {Promise<{cutoff: string, deleted: number, failed: number}>}
 */
async function deleteInactiveAccounts({ months = config.retention.inactiveAccountMonths, batchSize = 100, maxBatches = 20, now = new Date() } = {}) {
  const cutoff = cutoffDate(now, months).toISOString();
  let deleted = 0;
  const failedIds = new Set();

  for (let batch = 0; batch < maxBatches; batch++) {
    const { data: due, error } = await supabase.rpc('inactive_customer_accounts', { p_cutoff: cutoff, p_limit: batchSize });
    if (error) throw error;
    const todo = (due ?? []).map((r) => r.user_id).filter((id) => !failedIds.has(id));
    if (!todo.length) break;

    for (const userId of todo) {
      try {
        await deleteCustomerAccount(userId, 'inactive');
        deleted++;
      } catch (err) {
        // Skip this account for the rest of the run; it is retried tomorrow.
        failedIds.add(userId);
        console.error(`[accounts] could not delete inactive account ${userId}:`, err.message);
      }
    }
    if ((due ?? []).length < batchSize) break;
  }

  return { cutoff, deleted, failed: failedIds.size };
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Runs the clean-up shortly after start-up and then once a day. Returns a stop function. */
function scheduleDailyAccountCleanup({ firstRunMs = 2 * 60 * 1000 } = {}) {
  const run = () => deleteInactiveAccounts()
    .then((r) => console.log(`[accounts] deleted ${r.deleted} inactive account(s) with no order since ${r.cutoff}${r.failed ? `; ${r.failed} failed` : ''}`))
    .catch((err) => console.error('[accounts] inactive account clean-up failed:', err.message));
  const first = setTimeout(run, firstRunMs);
  const daily = setInterval(run, DAY_MS);
  first.unref?.();
  daily.unref?.();
  return () => { clearTimeout(first); clearInterval(daily); };
}

module.exports = { deleteInactiveAccounts, scheduleDailyAccountCleanup };
