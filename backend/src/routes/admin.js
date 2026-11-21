const express = require('express');
const multer = require('multer');
const config = require('../config');
const supabase = require('../lib/supabase');
const asyncHandler = require('../lib/asyncHandler');
const { HttpError, fromDbError } = require('../lib/errors');
const { parsePriceList } = require('../lib/priceList');
const { notifyOrder } = require('../lib/notify');
const { deleteCustomerAccount } = require('../lib/accountDeletion');
const {
  orderIdParams, adminOrderQuery, reasonBody, assignDriverBody, driverCreateBody, driverUpdateBody,
  productQuery, productUpdateBody, reportQuery, customerLookupQuery,
} = require('../validation');

const router = express.Router();

const PAGE_SIZE = 25;
const ACTIVE_STATUSES = ['pending_payment_verification', 'accepted_shopping', 'out_for_delivery'];
const ORDER_LIST_COLUMNS = [
  'id', 'order_number', 'created_at', 'goods_estimate', 'delivery_fee', 'total_amount',
  'payment_method', 'payment_reference', 'payment_status', 'order_status', 'village_zone',
  'delivery_address', 'driver_id', 'rejection_reason',
  'customer:users!orders_user_id_fkey(name, phone)', 'driver:drivers(name, phone)',
].join(', ');

const csvUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });

// Calls an admin SQL function and maps its business-rule errors.
async function adminRpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) {
    if (error.code === '23505') throw new HttpError(409, 'DUPLICATE', 'A record with this phone number or SKU already exists.');
    throw fromDbError(error) || error;
  }
  return data;
}

const idParam = (req) => orderIdParams.parse(req.params).id;

function todayInWindhoek() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Windhoek' }).format(new Date());
}

// ---- Session ------------------------------------------------------------------
router.get('/me', (req, res) => res.json({ admin: req.admin }));

// ---- Orders -------------------------------------------------------------------
/**
 * GET /api/admin/orders?view=payments|to_assign|active|all&status=&q=&page=
 *   payments   proof submitted, awaiting verification (oldest first)
 *   to_assign  payment verified, no rider yet (oldest first)
 *   active     all open orders
 *   all        everything (newest first), optional status filter
 * q: order number, e.g. 1001 or OSN-1001
 */
router.get('/orders', asyncHandler(async (req, res) => {
  const { view, status, q, page } = adminOrderQuery.parse(req.query);
  let query = supabase.from('orders').select(ORDER_LIST_COLUMNS, { count: 'exact' });

  if (view === 'payments') {
    query = query.eq('payment_status', 'pending_verification').neq('order_status', 'cancelled').order('created_at', { ascending: true });
  } else if (view === 'to_assign') {
    query = query.eq('payment_status', 'verified').eq('order_status', 'pending_payment_verification').order('created_at', { ascending: true });
  } else if (view === 'active') {
    query = query.in('order_status', ACTIVE_STATUSES).order('created_at', { ascending: true });
  } else {
    if (status) query = query.eq('order_status', status);
    query = query.order('created_at', { ascending: false });
  }

  if (q) {
    const number = q.toUpperCase().replace(/^OSN-?/, '');
    if (!/^\d+$/.test(number)) throw new HttpError(400, 'VALIDATION_ERROR', 'Search by order number, e.g. 1001 or OSN-1001.');
    query = query.eq('order_number', Number(number));
  }

  const { data, error, count } = await query.range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
  if (error) throw error;
  res.json({
    orders: data.map((o) => ({ ...o, reference: `OSN-${o.order_number}` })),
    page,
    pageSize: PAGE_SIZE,
    total: count ?? data.length,
  });
}));

router.get('/orders/:id', asyncHandler(async (req, res) => {
  const id = idParam(req);
  const { data: order, error } = await supabase
    .from('orders')
    .select(`*, customer:users!orders_user_id_fkey(name, phone, address, village_zone),
             driver:drivers(id, name, phone, vehicle_type),
             verifier:users!orders_payment_verified_by_fkey(name),
             order_items(sku, name, unit_price, quantity, line_total),
             order_status_history(status, created_at)`)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!order) throw new HttpError(404, 'ORDER_NOT_FOUND', 'Order not found.');

  const { data: codeRow } = await supabase
    .from('order_delivery_codes').select('failed_attempts').eq('order_id', id).maybeSingle();

  const { data: audit, error: auditError } = await supabase
    .from('admin_audit_log')
    .select('action, details, created_at, actor:users(name)')
    .eq('entity', 'order')
    .eq('entity_id', id)
    .order('created_at', { ascending: true });
  if (auditError) throw auditError;

  const sign = async (bucket, path) => {
    if (!path) return null;
    const { data } = await supabase.storage.from(bucket).createSignedUrl(path, config.uploads.signedUrlSeconds);
    return data?.signedUrl ?? null;
  };

  res.json({
    order: {
      ...order,
      reference: `OSN-${order.order_number}`,
      proof_of_payment_signed_url: await sign(config.uploads.proofBucket, order.proof_of_payment_url),
      receipt_signed_url: await sign('delivery-receipts', order.receipt_url),
      delivery_code_failed_attempts: codeRow?.failed_attempts ?? 0,
      audit: audit ?? [],
    },
  });
}));

router.post('/orders/:id/verify-payment', asyncHandler(async (req, res) => {
  const order = await adminRpc('admin_verify_payment', { p_admin: req.admin.id, p_order: idParam(req) });
  notifyOrder('payment_verified', order, [order.user_id]);
  res.json({ order });
}));

router.post('/orders/:id/reject-payment', asyncHandler(async (req, res) => {
  const { reason } = reasonBody.parse(req.body);
  const order = await adminRpc('admin_reject_payment', { p_admin: req.admin.id, p_order: idParam(req), p_reason: reason });
  notifyOrder('payment_rejected', order, [order.user_id]);
  res.json({ order });
}));

router.post('/orders/:id/assign-driver', asyncHandler(async (req, res) => {
  const { driver_id } = assignDriverBody.parse(req.body);
  const order = await adminRpc('admin_assign_driver', { p_admin: req.admin.id, p_order: idParam(req), p_driver: driver_id });
  const { data: driver } = await supabase.from('drivers').select('name, user_id').eq('id', driver_id).maybeSingle();
  notifyOrder('shopping', order, [order.user_id], { riderName: driver?.name ?? 'Your rider' });
  if (driver?.user_id) notifyOrder('rider_assigned', order, [driver.user_id]);
  res.json({ order });
}));

router.post('/orders/:id/cancel', asyncHandler(async (req, res) => {
  const { reason } = reasonBody.parse(req.body);
  const order = await adminRpc('admin_cancel_order', { p_admin: req.admin.id, p_order: idParam(req), p_reason: reason });
  notifyOrder('cancelled', order, [order.user_id]);
  res.json({ order });
}));

/** Closes a delivery the rider could not confirm with the customer's code. Reason required. */
router.post('/orders/:id/mark-delivered', asyncHandler(async (req, res) => {
  const { reason } = reasonBody.parse(req.body);
  const order = await adminRpc('admin_mark_delivered', { p_admin: req.admin.id, p_order: idParam(req), p_reason: reason });
  notifyOrder('delivered', order, [order.user_id]);
  res.json({ order });
}));

// ---- Riders -------------------------------------------------------------------
router.get('/drivers', asyncHandler(async (_req, res) => {
  const { data, error } = await supabase
    .from('drivers')
    .select('id, name, phone, vehicle_type, plate_number, status, user_id, created_at')
    .order('name');
  if (error) throw error;

  // Open deliveries per rider, so the manager can balance the load.
  const { data: open, error: openError } = await supabase
    .from('orders')
    .select('driver_id')
    .in('order_status', ['accepted_shopping', 'out_for_delivery'])
    .not('driver_id', 'is', null);
  if (openError) throw openError;
  const load = {};
  for (const o of open) load[o.driver_id] = (load[o.driver_id] || 0) + 1;

  res.json({ drivers: data.map((d) => ({ ...d, open_orders: load[d.id] || 0 })) });
}));

router.post('/drivers', asyncHandler(async (req, res) => {
  const body = driverCreateBody.parse(req.body);
  const driver = await adminRpc('admin_save_driver', { p_admin: req.admin.id, p_driver: null, p_data: body });
  res.status(201).json({ driver });
}));

router.patch('/drivers/:id', asyncHandler(async (req, res) => {
  const body = driverUpdateBody.parse(req.body);
  const driver = await adminRpc('admin_save_driver', { p_admin: req.admin.id, p_driver: idParam(req), p_data: body });
  res.json({ driver });
}));

// ---- Customers ----------------------------------------------------------------
/** GET /api/admin/customers?phone=0812345678 — find one customer, e.g. for a deletion request. */
router.get('/customers', asyncHandler(async (req, res) => {
  const { phone } = customerLookupQuery.parse(req.query);
  const { data: customer, error } = await supabase
    .from('users')
    .select('id, name, phone, address, village_zone, role, created_at')
    .eq('phone', phone)
    .maybeSingle();
  if (error) throw error;
  if (!customer) throw new HttpError(404, 'CUSTOMER_NOT_FOUND', 'No customer is registered with this number.');

  const { data: orders, error: ordersError } = await supabase
    .from('orders')
    .select('order_status, created_at')
    .eq('user_id', customer.id);
  if (ordersError) throw ordersError;
  const { data: rider, error: riderError } = await supabase.from('drivers').select('id').eq('user_id', customer.id).maybeSingle();
  if (riderError) throw riderError;

  res.json({
    customer: {
      ...customer,
      is_rider: Boolean(rider),
      orders: orders.length,
      open_orders: orders.filter((o) => ACTIVE_STATUSES.includes(o.order_status)).length,
      last_order_at: orders.reduce((latest, o) => (!latest || o.created_at > latest ? o.created_at : latest), null),
    },
  });
}));

// The app's wording speaks to the customer; the dashboard speaks to the admin.
const ADMIN_DELETION_MESSAGES = {
  OPEN_ORDERS: 'This customer has an order that is not finished. Deliver or cancel it first.',
  RIDER_ACCOUNT: 'This number is registered as a rider. Rider accounts cannot be deleted here.',
  ADMIN_ACCOUNT: 'Admin accounts cannot be deleted here.',
};

/**
 * DELETE /api/admin/customers/:id  { reason } — delete a customer's account at their
 * request (e.g. they can no longer open the app). Audited with the admin and reason;
 * then the same steps as "Delete my account" in the app.
 */
router.delete('/customers/:id', asyncHandler(async (req, res) => {
  const { reason } = reasonBody.parse(req.body);
  const userId = idParam(req);
  try {
    await adminRpc('admin_begin_customer_deletion', { p_admin: req.admin.id, p_user: userId, p_reason: reason });
    await deleteCustomerAccount(userId, 'admin_request');
  } catch (err) {
    if (err instanceof HttpError && ADMIN_DELETION_MESSAGES[err.code]) err.message = ADMIN_DELETION_MESSAGES[err.code];
    throw err;
  }
  res.status(204).end();
}));

// ---- Catalogue ----------------------------------------------------------------
router.get('/categories', asyncHandler(async (_req, res) => {
  const { data, error } = await supabase.from('categories').select('slug, name').order('sort_order');
  if (error) throw error;
  res.json({ categories: data });
}));

router.get('/products', asyncHandler(async (req, res) => {
  const { q, category, page } = productQuery.parse(req.query);
  let query = supabase
    .from('products')
    .select('id, sku, name, category, price, in_stock, image_url, last_synced_at, updated_at', { count: 'exact' })
    .order('name');
  if (category) query = query.eq('category', category);
  if (q) query = query.or(`name.ilike.%${q.replace(/[%,()*]/g, ' ')}%,sku.eq.${q.replace(/[^A-Za-z0-9_-]/g, '')}`);

  const { data, error, count } = await query.range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
  if (error) throw error;
  res.json({ products: data, page, pageSize: PAGE_SIZE, total: count ?? data.length });
}));

router.patch('/products/:id', asyncHandler(async (req, res) => {
  const body = productUpdateBody.parse(req.body);
  const product = await adminRpc('admin_update_product', { p_admin: req.admin.id, p_product: idParam(req), p_data: body });
  res.json({ product });
}));

/**
 * POST /api/admin/products/import  (multipart: file = CSV price list)
 * All-or-nothing: any invalid row means nothing is changed and every row error is returned.
 */
router.post('/products/import', csvUpload.single('file'), asyncHandler(async (req, res) => {
  if (!req.file) throw new HttpError(400, 'FILE_REQUIRED', 'Choose a CSV price list to upload.');
  const { rows, errors } = parsePriceList(req.file.buffer.toString('utf8'));
  if (errors.length) {
    return res.status(422).json({ error: { code: 'IMPORT_INVALID', message: 'Fix these rows and upload again. Nothing was changed.', details: errors } });
  }
  const result = await adminRpc('admin_import_products', { p_admin: req.admin.id, p_rows: rows });
  if (!result.ok) {
    return res.status(422).json({ error: { code: 'IMPORT_INVALID', message: 'Fix these rows and upload again. Nothing was changed.', details: result.errors } });
  }
  res.json({ result });
}));

// ---- Reports ------------------------------------------------------------------
router.get('/reports/daily', asyncHandler(async (req, res) => {
  const { date } = reportQuery.parse(req.query);
  const report = await adminRpc('admin_daily_report', { p_admin: req.admin.id, p_date: date || todayInWindhoek() });
  res.json({ report });
}));

module.exports = router;
