const { z } = require('zod');

const PAYMENT_METHODS = ['fnb_ewallet', 'easywallet', 'paypulse', 'eft'];

const cartItems = z
  .array(
    z.object({
      product_id: z.string().uuid(),
      quantity: z.number().int().min(1).max(50),
    }),
  )
  .min(1, 'Your cart is empty.')
  .max(60, 'Too many different items in one order.')
  .refine((items) => new Set(items.map((i) => i.product_id)).size === items.length, {
    message: 'Each product may appear only once.',
  });

const quoteBody = z.object({ items: cartItems });

const createOrderBody = z.object({
  items: cartItems,
  payment_method: z.enum(PAYMENT_METHODS),
  customer_notes: z.string().trim().max(300).optional(),
});

const orderIdParams = z.object({ id: z.string().uuid() });

// Multipart text fields arrive as strings; an empty string means "not given".
const paymentProofBody = z.object({
  payment_reference: z
    .string()
    .trim()
    .max(64)
    .regex(/^[A-Za-z0-9 \-_/#.]*$/, 'Reference may contain letters, numbers and - _ / # . only.')
    .optional()
    .transform((v) => (v ? v : undefined)),
});

// ---- Admin -----------------------------------------------------------------
const ORDER_VIEWS = ['payments', 'to_assign', 'active', 'all'];
const ORDER_STATUSES = ['pending_payment_verification', 'accepted_shopping', 'out_for_delivery', 'delivered', 'cancelled'];

const adminOrderQuery = z.object({
  view: z.enum(ORDER_VIEWS).default('payments'),
  status: z.enum(ORDER_STATUSES).optional(),
  q: z.string().trim().max(20).optional(),
  page: z.coerce.number().int().min(0).max(1000).default(0),
});

const reasonBody = z.object({ reason: z.string().trim().min(3, 'Please give a reason (at least 3 characters).').max(300) });

const assignDriverBody = z.object({ driver_id: z.string().uuid() });

const namibianPhone = z.string().trim().regex(/^\+264[0-9]{8,9}$/, 'Phone must be in the format +26481XXXXXXX.');

const driverCreateBody = z.object({
  name: z.string().trim().min(2).max(80),
  phone: namibianPhone,
  vehicle_type: z.enum(['scooter', 'motorbike']).default('scooter'),
  plate_number: z.string().trim().max(20).optional(),
});

const driverUpdateBody = driverCreateBody
  .partial()
  .extend({ status: z.enum(['offline', 'available', 'on_delivery']).optional() })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update.' });

const productQuery = z.object({
  q: z.string().trim().max(60).optional(),
  category: z.string().trim().max(40).optional(),
  page: z.coerce.number().int().min(0).max(1000).default(0),
});

const productUpdateBody = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    category: z.string().trim().max(40).optional(),
    price: z.number().min(0).max(100000).optional(),
    in_stock: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update.' });

const reportQuery = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD.').optional(),
});

// ---- Rider & device ------------------------------------------------------------
const riderStatusBody = z.object({ status: z.enum(['available', 'offline']) });

const dispatchBody = z.object({
  // Empty input must fail rather than become 0.
  final_goods_amount: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? undefined : String(v).replace(',', '.')),
    z.coerce.number({ invalid_type_error: 'Enter the receipt total.' }).min(0).max(100000),
  ),
});

const confirmDeliveryBody = z.object({ code: z.string().trim().regex(/^\d{4}$/, 'The delivery code has 4 digits.') });

const pushTokenBody = z.object({
  token: z.string().regex(/^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$/, 'Invalid push token.'),
  platform: z.enum(['ios', 'android']).optional(),
});

const customerOrdersQuery = z.object({ page: z.coerce.number().int().min(0).max(1000).default(0) });

// Accepts the number as people say it: 081 234 5678, 26481..., or +26481...
const customerLookupQuery = z.object({
  phone: z.string()
    .transform((s) => s.replace(/[\s-]/g, '').replace(/^0/, '+264').replace(/^264/, '+264'))
    .pipe(namibianPhone),
});

module.exports = {
  PAYMENT_METHODS, quoteBody, createOrderBody, orderIdParams, paymentProofBody,
  adminOrderQuery, reasonBody, assignDriverBody, driverCreateBody, driverUpdateBody,
  productQuery, productUpdateBody, reportQuery,
  riderStatusBody, dispatchBody, confirmDeliveryBody, pushTokenBody, customerOrdersQuery,
  customerLookupQuery,
};
