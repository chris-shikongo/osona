require('dotenv').config();

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

module.exports = {
  port: Number(process.env.PORT) || 8080,
  supabaseUrl: required('SUPABASE_URL'),
  supabaseServiceRoleKey: required('SUPABASE_SERVICE_ROLE_KEY'),
  corsOrigins: (process.env.CORS_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),

  uploads: {
    maxBytes: 5 * 1024 * 1024,
    proofBucket: 'payment-proofs',
    signedUrlSeconds: 60 * 10,
  },

  retention: {
    // Privacy notice: payment screenshots and till-slip photos are deleted after 12 months.
    photoMonths: Number(process.env.PHOTO_RETENTION_MONTHS) || 12,
    // Set PHOTO_RETENTION_JOB=off to disable the daily in-process run (e.g. when using an external cron).
    dailyJob: process.env.PHOTO_RETENTION_JOB !== 'off',
    // Privacy notice: customer accounts are deleted 12 months after the last order.
    inactiveAccountMonths: Number(process.env.INACTIVE_ACCOUNT_MONTHS) || 12,
    // Set ACCOUNT_CLEANUP_JOB=off to disable the daily in-process run (e.g. when using an external cron).
    accountCleanupJob: process.env.ACCOUNT_CLEANUP_JOB !== 'off',
  },

  // Public pages for the app and the Google Play listing (GET /privacy, GET /account-deletion).
  privacyUrl: process.env.PRIVACY_URL || '',
  support: {
    email: process.env.SUPPORT_EMAIL || '',
    phone: process.env.SUPPORT_PHONE || '',
  },

  paymentInfo: {
    payeeName: process.env.PAYEE_NAME || 'Osona Village Delivery',
    eft: {
      bankName: process.env.BANK_NAME || '',
      accountNumber: process.env.BANK_ACCOUNT_NUMBER || '',
      branchCode: process.env.BANK_BRANCH_CODE || '',
    },
    ewalletNumber: process.env.EWALLET_NUMBER || '',
  },
};
