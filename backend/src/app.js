const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const config = require('./config');
const { requireAuth } = require('./middleware/auth');
const { errorHandler } = require('./middleware/errorHandler');
const { requireAdmin } = require('./middleware/requireAdmin');
const ordersRouter = require('./routes/orders');
const adminRouter = require('./routes/admin');
const riderRouter = require('./routes/rider');
const meRouter = require('./routes/me');
const { accountDeletionPage } = require('./pages/accountDeletion');

const app = express();

app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin: config.corsOrigins.length ? config.corsOrigins : false }));
app.use(express.json({ limit: '50kb' }));

app.get('/health', (_req, res) => res.json({ status: 'ok' }));

// Public pages linked from the app and the Google Play listing.
app.get('/privacy', (_req, res) => {
  if (!config.privacyUrl) return res.status(503).type('text').send('The privacy notice link has not been set up yet.');
  res.redirect(302, config.privacyUrl);
});
app.get('/account-deletion', (_req, res) => res.type('html').send(accountDeletionPage()));

const apiLimiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false });
app.use('/api', apiLimiter);

// Public: bank / eWallet details shown at checkout.
app.get('/api/payment-info', (_req, res) => res.json({ paymentInfo: config.paymentInfo }));

app.use('/api/orders', requireAuth, ordersRouter);
app.use('/api/admin', requireAuth, requireAdmin, adminRouter);
app.use('/api/rider', requireAuth, riderRouter);
app.use('/api/me', requireAuth, meRouter);

app.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found.' } }));
app.use(errorHandler);

module.exports = app;
