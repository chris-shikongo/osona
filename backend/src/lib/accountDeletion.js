const supabase = require('./supabase');
const { fromDbError } = require('./errors');

const PHOTO_BUCKETS = ['payment-proofs', 'delivery-receipts'];

/**
 * Deletes a customer's account. Photos are deleted first, then the orders are
 * anonymised, then the login is removed. Each step can be repeated safely, so a
 * failed run can simply be retried. Order amounts and items are kept as
 * financial records (privacy notice).
 * @param {string} userId
 * @param {'customer_request'|'inactive'} reason
 */
async function deleteCustomerAccount(userId, reason = 'customer_request') {
  const { data: photos, error } = await supabase.rpc('account_deletion_photos', { p_user: userId });
  if (error) throw fromDbError(error) || error;

  let photosDeleted = 0;
  for (const bucket of PHOTO_BUCKETS) {
    const names = (photos ?? []).filter((p) => p.bucket_id === bucket).map((p) => p.name);
    if (!names.length) continue;
    const { data: removed, error: removeError } = await supabase.storage.from(bucket).remove(names);
    if (removeError) throw removeError;
    photosDeleted += removed?.length ?? 0;
  }

  const { error: anonError } = await supabase.rpc('anonymise_customer_orders', {
    p_user: userId, p_photos_deleted: photosDeleted, p_reason: reason,
  });
  if (anonError) throw fromDbError(anonError) || anonError;

  const { error: authError } = await supabase.auth.admin.deleteUser(userId);
  if (authError) throw authError;
}

module.exports = { deleteCustomerAccount };
