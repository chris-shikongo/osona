export const formatNAD = (amount) => {
  const n = Number(amount ?? 0);
  const abs = Math.abs(n).toLocaleString('en-NA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n < 0 ? '-' : ''}N$ ${abs}`;
};

const dateTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Windhoek', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
});
export const formatDateTime = (iso) => (iso ? dateTime.format(new Date(iso)) : '—');

export const todayInWindhoek = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Windhoek' }).format(new Date());

export function timeAgo(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  return hrs < 24 ? `${hrs} h ago` : `${Math.round(hrs / 24)} d ago`;
}

export const ORDER_STATUS = {
  pending_payment_verification: { label: 'Pending Payment Verification', tone: 'amber' },
  accepted_shopping: { label: 'Shopping in Progress', tone: 'blue' },
  out_for_delivery: { label: 'Out for Delivery', tone: 'purple' },
  delivered: { label: 'Delivered', tone: 'green' },
  cancelled: { label: 'Cancelled', tone: 'grey' },
};

export const PAYMENT_STATUS = {
  awaiting_proof: { label: 'Awaiting proof', tone: 'grey' },
  pending_verification: { label: 'Proof submitted', tone: 'amber' },
  verified: { label: 'Verified', tone: 'green' },
  rejected: { label: 'Rejected', tone: 'red' },
};

export const PAYMENT_METHOD = {
  fnb_ewallet: 'FNB eWallet',
  easywallet: 'EasyWallet',
  paypulse: 'PayPulse',
  eft: 'EFT / Bank transfer',
};

export const AUDIT_ACTION = {
  'payment.verified': 'Payment verified',
  'payment.rejected': 'Payment rejected',
  'order.driver_assigned': 'Rider assigned',
  'order.driver_reassigned': 'Rider changed',
  'order.cancelled': 'Order cancelled',
  'order.delivered_override': 'Marked delivered by admin',
  'customer.deleted': 'Customer account deleted',
};
