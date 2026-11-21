import React from 'react';
import { ORDER_STATUS, PAYMENT_STATUS } from '../lib/format';

export function Pill({ tone = 'grey', children }) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

export const OrderStatusPill = ({ status }) => {
  const s = ORDER_STATUS[status] ?? { label: status, tone: 'grey' };
  return <Pill tone={s.tone}>{s.label}</Pill>;
};

export const PaymentStatusPill = ({ status }) => {
  const s = PAYMENT_STATUS[status] ?? { label: status, tone: 'grey' };
  return <Pill tone={s.tone}>{s.label}</Pill>;
};

export function ErrorBanner({ error, onClose }) {
  if (!error) return null;
  return (
    <div className="banner banner-error" role="alert">
      <span>{error.message ?? String(error)}</span>
      {onClose && <button className="link" onClick={onClose}>Dismiss</button>}
    </div>
  );
}

export function Pager({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <button className="btn btn-ghost" disabled={page === 0} onClick={() => onPage(page - 1)}>‹ Previous</button>
      <span>Page {page + 1} of {pages}</span>
      <button className="btn btn-ghost" disabled={page + 1 >= pages} onClick={() => onPage(page + 1)}>Next ›</button>
    </div>
  );
}

export function Empty({ children }) {
  return <div className="empty">{children}</div>;
}
