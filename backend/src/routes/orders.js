const express = require('express');
const multer = require('multer');
const config = require('../config');
const supabase = require('../lib/supabase');
const asyncHandler = require('../lib/asyncHandler');
const { HttpError, fromDbError } = require('../lib/errors');
const { detectFileType } = require('../lib/fileType');
const { quoteBody, createOrderBody, orderIdParams, paymentProofBody, customerOrdersQuery } = require('../validation');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.uploads.maxBytes, files: 1, fields: 5 },
});

function rethrowDb(error) {
  throw fromDbError(error) || error;
}

const PROOF_ACCEPTED_FROM = ['awaiting_proof', 'rejected'];

/**
 * POST /api/orders/quote
 * Server-side price check for the cart (goods estimate + zone delivery fee).
 * Body: { items: [{ product_id, quantity }] }
 */
router.post('/quote', asyncHandler(async (req, res) => {
  const { items } = quoteBody.parse(req.body);
  const { data, error } = await supabase.rpc('quote_order', { p_user_id: req.user.id, p_items: items });
  if (error) rethrowDb(error);
  res.json({ quote: data });
}));

/**
 * POST /api/orders
 * Creates an order. Prices are recalculated from the catalogue inside one
 * database transaction; client-sent amounts are never accepted.
 * Body: { items: [{ product_id, quantity }], payment_method, customer_notes? }
 */
router.post('/', asyncHandler(async (req, res) => {
  const body = createOrderBody.parse(req.body);
  const { data, error } = await supabase.rpc('create_order', {
    p_user_id: req.user.id,
    p_items: body.items,
    p_payment_method: body.payment_method,
    p_notes: body.customer_notes ?? null,
  });
  if (error) rethrowDb(error);
  res.status(201).json({ order: data });
}));

/**
 * POST /api/orders/:id/payment-proof   (multipart/form-data)
 * Fields: proof (file: JPG/PNG/WEBP/PDF, max 5 MB) and/or payment_reference (text).
 * At least one is required. Moves payment_status to pending_verification.
 */
router.post('/:id/payment-proof', upload.single('proof'), asyncHandler(async (req, res) => {
  const { id } = orderIdParams.parse(req.params);
  const { payment_reference } = paymentProofBody.parse(req.body ?? {});

  if (!req.file && !payment_reference) {
    throw new HttpError(400, 'PROOF_REQUIRED', 'Upload a payment screenshot or enter the SMS transaction reference.');
  }

  const { data: order, error: findError } = await supabase
    .from('orders')
    .select('id, user_id, payment_status, order_status')
    .eq('id', id)
    .maybeSingle();
  if (findError) throw findError;
  if (!order || order.user_id !== req.user.id) {
    throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.');
  }
  if (order.order_status === 'cancelled' || !PROOF_ACCEPTED_FROM.includes(order.payment_status)) {
    throw new HttpError(409, 'PROOF_NOT_ACCEPTED', 'Payment proof has already been submitted for this order.');
  }

  let objectPath = null;
  if (req.file) {
    const type = detectFileType(req.file.buffer);
    if (!type) {
      throw new HttpError(415, 'UNSUPPORTED_FILE', 'Please upload a JPG, PNG, WEBP image or a PDF.');
    }
    objectPath = `${req.user.id}/${order.id}/${Date.now()}.${type.ext}`;
    const { error: uploadError } = await supabase.storage
      .from(config.uploads.proofBucket)
      .upload(objectPath, req.file.buffer, { contentType: type.mime, upsert: false });
    if (uploadError) throw uploadError;
  }

  const patch = { payment_status: 'pending_verification', rejection_reason: null };
  if (objectPath) patch.proof_of_payment_url = objectPath;
  if (payment_reference) patch.payment_reference = payment_reference;

  // Conditional update guards against double submission from two devices.
  const { data: updated, error: updateError } = await supabase
    .from('orders')
    .update(patch)
    .eq('id', order.id)
    .eq('user_id', req.user.id)
    .in('payment_status', PROOF_ACCEPTED_FROM)
    .select('id, order_number, payment_status, order_status, payment_reference, proof_of_payment_url, total_amount')
    .maybeSingle();

  if (updateError || !updated) {
    if (objectPath) await supabase.storage.from(config.uploads.proofBucket).remove([objectPath]);
    if (updateError) throw updateError;
    throw new HttpError(409, 'PROOF_NOT_ACCEPTED', 'Payment proof has already been submitted for this order.');
  }

  res.json({ order: { ...updated, reference: `OSN-${updated.order_number}` } });
}));

/**
 * GET /api/orders/:id
 * Order detail with line items, status history and short-lived signed URLs.
 */
/**
 * GET /api/orders?page=
 * The customer's own orders, newest first.
 */
router.get('/', asyncHandler(async (req, res) => {
  const { page } = customerOrdersQuery.parse(req.query);
  const size = 20;
  const { data, error } = await supabase
    .from('orders')
    .select('id, order_number, created_at, total_amount, order_status, payment_status, order_items(quantity)')
    .eq('user_id', req.user.id)
    .order('created_at', { ascending: false })
    .range(page * size, page * size + size - 1);
  if (error) throw error;
  res.json({
    orders: data.map((o) => ({
      ...o,
      reference: `OSN-${o.order_number}`,
      item_count: (o.order_items ?? []).reduce((n, i) => n + i.quantity, 0),
      order_items: undefined,
    })),
    page,
  });
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const { id } = orderIdParams.parse(req.params);
  const { data: order, error } = await supabase
    .from('orders')
    .select(`*, order_items(product_id, sku, name, unit_price, quantity, line_total), order_status_history(status, created_at),
             driver:drivers(name, phone, vehicle_type)`)
    .eq('id', id)
    .eq('user_id', req.user.id)
    .maybeSingle();
  if (error) throw error;
  if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.');

  const sign = async (bucket, path) => {
    if (!path) return null;
    const { data } = await supabase.storage.from(bucket).createSignedUrl(path, config.uploads.signedUrlSeconds);
    return data?.signedUrl ?? null;
  };

  // The delivery code is shown only while the order is on the road.
  let deliveryCode = null;
  if (order.order_status === 'out_for_delivery') {
    const { data: codeRow } = await supabase.from('order_delivery_codes').select('code').eq('order_id', order.id).maybeSingle();
    deliveryCode = codeRow?.code ?? null;
  }

  res.json({
    order: {
      ...order,
      reference: `OSN-${order.order_number}`,
      delivery_code: deliveryCode,
      proof_of_payment_signed_url: await sign(config.uploads.proofBucket, order.proof_of_payment_url),
      receipt_signed_url: await sign('delivery-receipts', order.receipt_url),
    },
  });
}));

module.exports = router;
