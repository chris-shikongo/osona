const express = require('express');
const supabase = require('../lib/supabase');
const asyncHandler = require('../lib/asyncHandler');
const { HttpError } = require('../lib/errors');
const { deleteCustomerAccount } = require('../lib/accountDeletion');
const { pushTokenBody } = require('../validation');

const router = express.Router();

/** POST /api/me/push-token  { token, platform } — register this device for notifications. */
router.post('/push-token', asyncHandler(async (req, res) => {
  const { token, platform } = pushTokenBody.parse(req.body);
  const { error } = await supabase
    .from('push_tokens')
    .upsert({ token, user_id: req.user.id, platform: platform ?? null, updated_at: new Date().toISOString() }, { onConflict: 'token' });
  if (error) throw error;
  res.status(204).end();
}));

/** DELETE /api/me/push-token  { token } — stop notifications on this device (sign-out). */
router.delete('/push-token', asyncHandler(async (req, res) => {
  const { token } = pushTokenBody.pick({ token: true }).parse(req.body);
  const { error } = await supabase.from('push_tokens').delete().eq('token', token).eq('user_id', req.user.id);
  if (error) throw error;
  res.status(204).end();
}));

/**
 * DELETE /api/me  { confirm: "DELETE" } — the customer deletes their own account
 * (see lib/accountDeletion.js for what is deleted and what is kept).
 */
router.delete('/', asyncHandler(async (req, res) => {
  if (req.body?.confirm !== 'DELETE') {
    throw new HttpError(400, 'CONFIRMATION_REQUIRED', 'Please confirm that you want to delete your account.');
  }
  await deleteCustomerAccount(req.user.id, 'customer_request');
  res.status(204).end();
}));

module.exports = router;
