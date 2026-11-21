// One-off run: `npm run delete-inactive-accounts` (for an external scheduler or a manual check).
const { deleteInactiveAccounts } = require('./deleteInactiveAccounts');

deleteInactiveAccounts()
  .then((r) => {
    console.log(`Deleted ${r.deleted} inactive account(s) with no order since ${r.cutoff}.${r.failed ? ` ${r.failed} failed; see the log above.` : ''}`);
    process.exit(r.failed ? 1 : 0);
  })
  .catch((err) => {
    console.error('Inactive account clean-up failed:', err.message);
    process.exit(1);
  });
