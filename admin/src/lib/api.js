import { supabase } from './supabase';

const API_URL = import.meta.env.VITE_API_URL;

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
    throw new ApiError(0, 'NETWORK', 'Cannot reach the server. Check the internet connection.');
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const e = json.error ?? {};
    throw new ApiError(res.status, e.code, e.message ?? 'Something went wrong.', e.details);
  }
  return json;
}

const qs = (params) => {
  const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== '' && v !== null));
  return s.toString() ? `?${s}` : '';
};

export const api = {
  me: () => request('/api/admin/me'),

  orders: (params) => request(`/api/admin/orders${qs(params)}`),
  order: (id) => request(`/api/admin/orders/${id}`),
  verifyPayment: (id) => request(`/api/admin/orders/${id}/verify-payment`, { method: 'POST' }),
  rejectPayment: (id, reason) => request(`/api/admin/orders/${id}/reject-payment`, { method: 'POST', body: { reason } }),
  assignDriver: (id, driverId) => request(`/api/admin/orders/${id}/assign-driver`, { method: 'POST', body: { driver_id: driverId } }),
  cancelOrder: (id, reason) => request(`/api/admin/orders/${id}/cancel`, { method: 'POST', body: { reason } }),
  markDelivered: (id, reason) => request(`/api/admin/orders/${id}/mark-delivered`, { method: 'POST', body: { reason } }),

  drivers: () => request('/api/admin/drivers'),
  createDriver: (data) => request('/api/admin/drivers', { method: 'POST', body: data }),
  updateDriver: (id, data) => request(`/api/admin/drivers/${id}`, { method: 'PATCH', body: data }),

  categories: () => request('/api/admin/categories'),
  products: (params) => request(`/api/admin/products${qs(params)}`),
  updateProduct: (id, data) => request(`/api/admin/products/${id}`, { method: 'PATCH', body: data }),
  importProducts: (file) => {
    const form = new FormData();
    form.append('file', file);
    return request('/api/admin/products/import', { method: 'POST', form });
  },

  dailyReport: (date) => request(`/api/admin/reports/daily${qs({ date })}`),

  findCustomer: (phone) => request(`/api/admin/customers${qs({ phone })}`),
  deleteCustomer: (id, reason) => request(`/api/admin/customers/${id}`, { method: 'DELETE', body: { reason } }),
};
