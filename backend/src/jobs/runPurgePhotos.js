// One-off run: `npm run purge-photos` (for an external scheduler or a manual check).
const { purgePhotos } = require('./purgePhotos');

purgePhotos()
  .then((r) => {
    console.log(`Deleted ${r.deleted} photo(s) older than ${r.cutoff} from ${r.orders} order(s).`);
    process.exit(0);
  })
  .catch((err) => {
    console.error('Photo purge failed:', err.message);
    process.exit(1);
  });
