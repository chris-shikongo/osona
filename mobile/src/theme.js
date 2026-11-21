// Simple, high-contrast palette that stays readable on budget screens in sunlight.
export const colors = {
  primary: '#0B6E4F',
  primaryDark: '#08513A',
  accent: '#F2A900',
  background: '#F6F7F5',
  surface: '#FFFFFF',
  text: '#1B1F1D',
  muted: '#5F6B66',
  border: '#DDE2DF',
  danger: '#B42318',
  warningBg: '#FFF6E0',
  warningText: '#7A5200',
};

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 };

export const font = { small: 13, body: 15, large: 18, title: 22 };

// All money is handled in cents on the device to avoid floating-point drift.
export const toCents = (amount) => Math.round(Number(amount) * 100);

export const formatNAD = (cents) =>
  `N$ ${(cents / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;

export const PAYMENT_METHODS = [
  { key: 'fnb_ewallet', label: 'FNB eWallet', kind: 'ewallet' },
  { key: 'easywallet', label: 'EasyWallet (Bank Windhoek)', kind: 'ewallet' },
  { key: 'paypulse', label: 'PayPulse (Standard Bank)', kind: 'ewallet' },
  { key: 'eft', label: 'EFT / Bank Transfer', kind: 'eft' },
];

export const ORDER_STATUS = {
  pending_payment_verification: { label: 'Pending Payment Verification', short: 'Checking payment', bg: '#FFF4DC', fg: '#8A5A00' },
  accepted_shopping: { label: 'Order Accepted & Shopping in Progress', short: 'Shopping', bg: '#E6F0FB', fg: '#1D4F91' },
  out_for_delivery: { label: 'Out for Delivery (Scooter Dispatched)', short: 'On the way', bg: '#F0EAFB', fg: '#5B3B9A' },
  delivered: { label: 'Delivered', short: 'Delivered', bg: '#E3F4EA', fg: '#17663A' },
  cancelled: { label: 'Cancelled', short: 'Cancelled', bg: '#EEF0EF', fg: '#4B5551' },
};

export const formatDateTime = (iso) =>
  iso ? new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
