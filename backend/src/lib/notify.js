// Push notifications through the Expo push service.
// Sending never blocks or fails the request that triggered it.
const supabase = require('./supabase');

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const CHUNK = 100;

async function sendPush(userIds, { title, body, data }) {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (!ids.length || process.env.PUSH_DISABLED === 'true') return;

  const { data: rows, error } = await supabase.from('push_tokens').select('token, user_id').in('user_id', ids);
  if (error) throw error;
  if (!rows?.length) return;

  for (let i = 0; i < rows.length; i += CHUNK) {
    const batch = rows.slice(i, i + CHUNK);
    const res = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(batch.map((r) => ({
        to: r.token, title, body, data, sound: 'default', priority: 'high', channelId: 'orders',
      }))),
    });
    const json = await res.json().catch(() => ({}));
    // Forget devices that uninstalled the app or revoked permission.
    const dead = (json.data ?? [])
      .map((ticket, idx) => (ticket?.details?.error === 'DeviceNotRegistered' ? batch[idx].token : null))
      .filter(Boolean);
    if (dead.length) await supabase.from('push_tokens').delete().in('token', dead);
  }
}

const ref = (order) => `OSN-${order.order_number}`;

const MESSAGES = {
  payment_verified: (o) => ({
    title: 'Payment confirmed',
    body: `We have confirmed your payment for ${ref(o)}. Shopping starts shortly.`,
  }),
  payment_rejected: (o) => ({
    title: 'Payment not confirmed',
    body: `${ref(o)}: ${o.rejection_reason}. Open the app to send proof of payment again.`,
  }),
  shopping: (o, { riderName }) => ({
    title: 'Shopping in progress',
    body: `${riderName} is shopping for ${ref(o)} at Woermann Brock.`,
  }),
  dispatched: (o, { code }) => ({
    title: 'On the way',
    body: `${ref(o)} has left the store. Your delivery code is ${code}. Give it to the rider when your groceries arrive.`,
  }),
  delivered: (o) => ({
    title: 'Delivered',
    body: `${ref(o)} has been delivered. Thank you for shopping with Osona Delivery.`,
  }),
  cancelled: (o) => ({
    title: 'Order cancelled',
    body: `${ref(o)} was cancelled: ${o.cancelled_reason}.${o.refund_due ? ' Your payment will be refunded.' : ''}`,
  }),
  rider_assigned: (o) => ({
    title: 'New order assigned',
    body: `${ref(o)} · ${o.village_zone}. Open the app to start shopping.`,
  }),
};

/**
 * Fire-and-forget order notification.
 * @param {string} event key of MESSAGES
 * @param {object} order needs id, order_number and the fields its message uses
 * @param {string[]} userIds recipients (auth user ids)
 * @param {object} extra values for the message template
 * @returns {Promise<void>} resolves when sending is finished; never rejects
 */
function notifyOrder(event, order, userIds, extra = {}) {
  const msg = MESSAGES[event](order, extra);
  return sendPush(userIds, { ...msg, data: { orderId: order.id, event } })
    .catch((err) => console.error(`[push] ${event} for ${ref(order)} failed:`, err.message));
}

module.exports = { notifyOrder, sendPush };
