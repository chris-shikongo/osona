const app = require('./app');
const config = require('./config');
const { scheduleDailyPurge } = require('./jobs/purgePhotos');
const { scheduleDailyAccountCleanup } = require('./jobs/deleteInactiveAccounts');

app.listen(config.port, () => {
  console.log(`Osona Delivery API listening on port ${config.port}`);
  if (config.retention.dailyJob) scheduleDailyPurge();
  if (config.retention.accountCleanupJob) scheduleDailyAccountCleanup();
});
