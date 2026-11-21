import { supabase } from './supabase';

const API_URL = process.env.EXPO_PUBLIC_API_URL;

// Public web pages served by the backend (also used in the Google Play listing).
export const PRIVACY_URL = `${API_URL}/privacy`;

export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function request(path, { method = 'GET', body, form } = {}) {
  const { data } = await supabase.auth.getSession();
  const headers = { Accept: 'application/json' };
  if (data.session) headers.Authorization = `Bearer ${data.session.access_token}`;
  if (body) headers['Content-Type'] = 'application/json';

  let res;
  try {
    res = await fetch(`${API_URL}${path}`, { method, headers, body: form ?? (body ? JSON.stringify(body) : undefined) });
  } catch {
    throw new ApiError(0, 'NETWORK', 'No connection. Check your mobile data and try again.');
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = json.error ?? {};
    throw new ApiError(res.status, e.code, e.message ?? 'Something went wrong.', e.details);
  }
  return json;
}

export const api = {
  paymentInfo: () => request('/api/payment-info'),

  quote: (items) => request('/api/orders/quote', { method: 'POST', body: { items } }),

  createOrder: ({ items, paymentMethod, notes }) =>
    request('/api/orders', {
      method: 'POST',
      body: { items, payment_method: paymentMethod, customer_notes: notes || undefined },
    }),

  uploadPaymentProof: (orderId, { image, reference }) => {
    const form = new FormData();
    if (reference) form.append('payment_reference', reference);
    if (image) {
      form.append('proof', {
        uri: image.uri,
        name: image.fileName || 'payment-proof.jpg',
        type: image.mimeType || 'image/jpeg',
      });
    }
    return request(`/api/orders/${orderId}/payment-proof`, { method: 'POST', form });
  },

  getOrder: (orderId) => request(`/api/orders/${orderId}`),
  myOrders: (page = 0) => request(`/api/orders?page=${page}`),

  savePushToken: (token, platform) => request('/api/me/push-token', { method: 'POST', body: { token, platform } }),
  removePushToken: (token) => request('/api/me/push-token', { method: 'DELETE', body: { token } }),
  deleteAccount: () => request('/api/me', { method: 'DELETE', body: { confirm: 'DELETE' } }),

  // Rider mode
  riderMe: () => request('/api/rider/me'),
  riderSetStatus: (status) => request('/api/rider/me/status', { method: 'PATCH', body: { status } }),
  riderOrders: () => request('/api/rider/orders'),
  riderOrder: (orderId) => request(`/api/rider/orders/${orderId}`),
  riderDispatch: (orderId, { photo, amount }) => {
    const form = new FormData();
    form.append('final_goods_amount', String(amount));
    form.append('receipt', { uri: photo.uri, name: photo.fileName || 'receipt.jpg', type: photo.mimeType || 'image/jpeg' });
    return request(`/api/rider/orders/${orderId}/dispatch`, { method: 'POST', form });
  },
  riderConfirmDelivery: (orderId, code) =>
    request(`/api/rider/orders/${orderId}/confirm-delivery`, { method: 'POST', body: { code } }),
};
