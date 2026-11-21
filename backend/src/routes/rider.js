const express = require('express');
const multer = require('multer');
const config = require('../config');
const supabase = require('../lib/supabase');
const asyncHandler = require('../lib/asyncHandler');
const { HttpError, fromDbError } = require('../lib/errors');
const { detectFileType } = require('../lib/fileType');
const { notifyOrder } = require('../lib/notify');
const { orderIdParams, riderStatusBody, dispatchBody, confirmDeliveryBody } = require('../validation');

const router = express.Router();

const RECEIPT_BUCKET = 'delivery-receipts';
const OPEN_STATUSES = ['accepted_shopping', 'out_for_delivery'];
// Deliberately excludes anything payment- or code-related.
const RIDER_ORDER_COLUMNS = [
  'id', 'order_number', 'created_at', 'order_status', 'delivery_address', 'village_zone',
  'latitude', 'longitude', 'customer_notes', 'goods_estimate', 'final_goods_amount', 'dispatched_at',
  'customer:users!orders_user_id_fkey(name, phone)',
].join(', ');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.uploads.maxBytes, files: 1, fields: 5 } });

async function riderRpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw fromDbError(error) || error;
  return data;
}

// Links the signed-in phone to its rider record (first time) and loads it.
const requireRider = asyncHandler(async (req, _res, next) => {
  req.rider = await riderRpc('rider_claim', { p_user: req.user.id });
  next();
});
router.use(requireRider);

const withRef = (o) => ({ ...o, reference: `OSN-${o.order_number}` });

router.get('/me', (req, res) => res.json({ rider: req.rider }));

router.patch('/me/status', asyncHandler(async (req, res) => {
  const { status } = riderStatusBody.parse(req.body);
  const rider = await riderRpc('rider_set_status', { p_user: req.user.id, p_status: status });
  res.json({ rider });
}));

/** GET /api/rider/orders — this rider's open orders, oldest first. */
router.get('/orders', asyncHandler(async (req, res) => {
  const { data, error } = await supabase
    .from('orders')
    .select(`${RIDER_ORDER_COLUMNS}, order_items(quantity)`)
    .eq('driver_id', req.rider.id)
    .in('order_status', OPEN_STATUSES)
    .order('created_at', { ascending: true });
  if (error) throw error;
  res.json({
    orders: data.map((o) => ({
      ...withRef(o),
      item_count: (o.order_items ?? []).reduce((n, i) => n + i.quantity, 0),
      order_items: undefined,
    })),
  });
}));

router.get('/orders/:id', asyncHandler(async (req, res) => {
  const { id } = orderIdParams.parse(req.params);
  const { data, error } = await supabase
    .from('orders')
    .select(`${RIDER_ORDER_COLUMNS}, order_items(sku, name, unit_price, quantity, line_total)`)
    .eq('id', id)
    .eq('driver_id', req.rider.id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  res.json({ order: withRef(data) });
}));

/**
 * POST /api/rider/orders/:id/dispatch  (multipart)
 * Fields: receipt (photo of the Woermann Brock till slip), final_goods_amount.
 * Moves the order to Out for Delivery and sends the customer their delivery code.
 */
router.post('/orders/:id/dispatch', upload.single('receipt'), asyncHandler(async (req, res) => {
  const { id } = orderIdParams.parse(req.params);
  const { final_goods_amount } = dispatchBody.parse(req.body ?? {});
  if (!req.file) throw new HttpError(400, 'RECEIPT_REQUIRED', 'Take a photo of the till receipt first.');

  const type = detectFileType(req.file.buffer);
  if (!type || type.mime === 'application/pdf') {
    throw new HttpError(415, 'UNSUPPORTED_FILE', 'The receipt must be a photo (JPG, PNG or WEBP).');
  }

  // Check ownership and state before storing anything.
  const { data: current, error: findError } = await supabase
    .from('orders').select('id, order_status').eq('id', id).eq('driver_id', req.rider.id).maybeSingle();
  if (findError) throw findError;
  if (!current) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  if (current.order_status !== 'accepted_shopping') {
    throw new HttpError(409, 'INVALID_ORDER_STATE', 'This order has already been dispatched.');
  }

  const path = `${id}/${Date.now()}.${type.ext}`;
  const { error: uploadError } = await supabase.storage.from(RECEIPT_BUCKET)
    .upload(path, req.file.buffer, { contentType: type.mime, upsert: false });
  if (uploadError) throw uploadError;

  let order;
  try {
    order = await riderRpc('rider_dispatch', {
      p_user: req.user.id, p_order: id, p_receipt_path: path, p_final_amount: final_goods_amount,
    });
  } catch (err) {
    await supabase.storage.from(RECEIPT_BUCKET).remove([path]);
    throw err;
  }

  const { data: codeRow } = await supabase.from('order_delivery_codes').select('code').eq('order_id', id).maybeSingle();
  if (codeRow) notifyOrder('dispatched', order, [order.user_id], { code: codeRow.code });

  res.json({ order: withRef({ ...order, user_id: undefined }) });
}));

/**
 * POST /api/rider/orders/:id/confirm-delivery  { code }
 * 422 with attempts_left when the code is wrong; locked after 5 wrong codes.
 */
router.post('/orders/:id/confirm-delivery', asyncHandler(async (req, res) => {
  const { id } = orderIdParams.parse(req.params);
  const { code } = confirmDeliveryBody.parse(req.body);
  const result = await riderRpc('rider_confirm_delivery', { p_user: req.user.id, p_order: id, p_code: code });

  if (!result.ok) {
    throw new HttpError(422, result.locked ? 'DELIVERY_CODE_LOCKED' : 'WRONG_DELIVERY_CODE',
      result.locked
        ? 'Too many wrong codes. Call the store manager to confirm this delivery.'
        : `Wrong code. ${result.attempts_left} attempt(s) left. Ask the customer to check the code in their app or notification.`,
      { attempts_left: result.attempts_left, locked: result.locked });
  }

  notifyOrder('delivered', result, [result.user_id]);
  res.json({ order: withRef({ ...result, user_id: undefined, ok: undefined }) });
}));

module.exports = router;
