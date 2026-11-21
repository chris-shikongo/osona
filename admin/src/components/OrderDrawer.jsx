import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { AUDIT_ACTION, formatDateTime, formatNAD, ORDER_STATUS, PAYMENT_METHOD } from '../lib/format';
import { ErrorBanner, OrderStatusPill, PaymentStatusPill } from './ui.jsx';

export default function OrderDrawer({ orderId, onClose, onChanged }) {
  const [order, setOrder] = useState(null);
  const [drivers, setDrivers] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState(null);       // 'reject' | 'cancel' | 'deliver' | null
  const [reason, setReason] = useState('');
  const [driverId, setDriverId] = useState('');

  const load = useCallback(async () => {
    try {
      const [{ order: o }, { drivers: d }] = await Promise.all([api.order(orderId), api.drivers()]);
      setOrder(o);
      setDrivers(d);
      setDriverId(o.driver_id ?? '');
    } catch (e) {
      setError(e);
    }
  }, [orderId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const run = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      const { order: updated } = await fn();
      setMode(null);
      setReason('');
      await load();
      onChanged();
      if (updated?.refund_due) window.alert('This order was already paid. Record and process a refund to the customer.');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const verify = () => {
    const ok = window.confirm(
      `Confirm you have seen ${formatNAD(order.total_amount)} received in the ${PAYMENT_METHOD[order.payment_method]} statement`
      + `${order.payment_reference ? ` with reference "${order.payment_reference}"` : ''} for ${order.reference}.`,
    );
    if (ok) run(() => api.verifyPayment(order.id));
  };

  const canDecidePayment = order && order.payment_status === 'pending_verification' && order.order_status !== 'cancelled';
  const canAssign = order && order.payment_status === 'verified' && ['pending_payment_verification', 'accepted_shopping'].includes(order.order_status);
  const canCancel = order && !['delivered', 'cancelled'].includes(order.order_status);
  const canMarkDelivered = order && order.order_status === 'out_for_delivery';
  const selectableDrivers = drivers.filter((d) => d.status !== 'offline');

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()} aria-label="Order details">
        <header className="drawer-head">
          <div>
            <h2>{order?.reference ?? 'Order'}</h2>
            {order && <div className="pill-row"><OrderStatusPill status={order.order_status} /><PaymentStatusPill status={order.payment_status} /></div>}
          </div>
          <button className="btn btn-ghost" onClick={onClose} aria-label="Close">✕</button>
        </header>

        <ErrorBanner error={error} onClose={() => setError(null)} />
        {!order ? <p className="muted">Loading…</p> : (
          <div className="drawer-body">
            {/* ---- Payment ------------------------------------------------ */}
            <section className="panel">
              <h3>Payment</h3>
              <dl className="facts">
                <dt>Amount due</dt><dd className="big">{formatNAD(order.total_amount)}</dd>
                <dt>Method</dt><dd>{PAYMENT_METHOD[order.payment_method]}</dd>
                <dt>SMS / bank reference</dt><dd>{order.payment_reference || <span className="muted">Not given</span>}</dd>
                {order.verifier && <><dt>Verified by</dt><dd>{order.verifier.name} · {formatDateTime(order.payment_verified_at)}</dd></>}
                {order.rejection_reason && <><dt>Rejection reason</dt><dd>{order.rejection_reason}</dd></>}
              </dl>
              {order.proof_of_payment_signed_url ? (
                /\.pdf(\?|$)/i.test(order.proof_of_payment_url ?? '') ? (
                  <a className="btn btn-ghost" href={order.proof_of_payment_signed_url} target="_blank" rel="noreferrer">Open payment proof (PDF)</a>
                ) : (
                  <a href={order.proof_of_payment_signed_url} target="_blank" rel="noreferrer" title="Open full size">
                    <img className="proof" src={order.proof_of_payment_signed_url} alt="Customer payment screenshot" />
                  </a>
                )
              ) : (
                <p className="muted small">
                  {order.photos_purged_at
                    ? `Photos for this order were deleted ${formatDateTime(order.photos_purged_at)} under the 12-month retention rule.`
                    : 'No screenshot uploaded.'}
                </p>
              )}

              {canDecidePayment && mode !== 'reject' && (
                <div className="actions">
                  <button className="btn btn-primary" disabled={busy} onClick={verify}>Verify payment</button>
                  <button className="btn btn-danger-ghost" disabled={busy} onClick={() => setMode('reject')}>Reject…</button>
                </div>
              )}
              {mode === 'reject' && (
                <ReasonForm
                  label="Why is this payment rejected? The customer will see this."
                  placeholder="e.g. Amount received is N$ 50.00, not N$ 101.47"
                  reason={reason} setReason={setReason} busy={busy}
                  confirmLabel="Reject payment" danger
                  onCancel={() => setMode(null)}
                  onConfirm={() => run(() => api.rejectPayment(order.id, reason))}
                />
              )}
            </section>

            {/* ---- Rider ----------------------------------------------------- */}
            {(canAssign || order.driver) && (
              <section className="panel">
                <h3>Rider</h3>
                {order.driver && <p><strong>{order.driver.name}</strong> · {order.driver.phone} · {order.driver.vehicle_type}</p>}
                {canAssign && (
                  selectableDrivers.length === 0 ? (
                    <p className="muted small">No riders are available. Set a rider to “available” on the Riders page.</p>
                  ) : (
                    <div className="actions">
                      <select value={driverId} onChange={(e) => setDriverId(e.target.value)}>
                        <option value="">Choose a rider…</option>
                        {selectableDrivers.map((d) => (
                          <option key={d.id} value={d.id}>{d.name} ({d.status === 'available' ? 'available' : 'on delivery'}, {d.open_orders} open)</option>
                        ))}
                      </select>
                      <button className="btn btn-primary" disabled={busy || !driverId || driverId === order.driver_id}
                        onClick={() => run(() => api.assignDriver(order.id, driverId))}>
                        {order.driver ? 'Change rider' : 'Assign & start shopping'}
                      </button>
                    </div>
                  )
                )}
              </section>
            )}

            {/* ---- Delivery ---------------------------------------------------- */}
            {(order.final_goods_amount != null || canMarkDelivered) && (
              <section className="panel">
                <h3>Delivery</h3>
                {order.final_goods_amount != null && (
                  <>
                    <dl className="facts">
                      <dt>Estimate paid</dt><dd>{formatNAD(order.goods_estimate)}</dd>
                      <dt>Till receipt</dt><dd>{formatNAD(order.final_goods_amount)}</dd>
                      <dt>Difference to settle</dt>
                      <dd className={Number(order.final_goods_amount) !== Number(order.goods_estimate) ? 'strong' : ''}>
                        {formatNAD(Number(order.final_goods_amount) - Number(order.goods_estimate))}
                        {Number(order.final_goods_amount) < Number(order.goods_estimate) ? ' (refund customer)' : Number(order.final_goods_amount) > Number(order.goods_estimate) ? ' (customer owes)' : ''}
                      </dd>
                      {order.dispatched_at && <><dt>Dispatched</dt><dd>{formatDateTime(order.dispatched_at)}</dd></>}
                      {order.delivered_at && <><dt>Delivered</dt><dd>{formatDateTime(order.delivered_at)}</dd></>}
                    </dl>
                    {order.receipt_signed_url ? (
                      <a href={order.receipt_signed_url} target="_blank" rel="noreferrer" title="Open full size">
                        <img className="proof" src={order.receipt_signed_url} alt="Woermann Brock till receipt" />
                      </a>
                    ) : order.photos_purged_at && (
                      <p className="muted small">Till-slip photo deleted {formatDateTime(order.photos_purged_at)} under the 12-month photo retention rule.</p>
                    )}
                  </>
                )}
                {canMarkDelivered && (
                  <>
                    <p className="muted small">
                      The rider confirms delivery with the customer's 4-digit code.
                      {order.delivery_code_failed_attempts > 0 && ` Wrong codes entered: ${order.delivery_code_failed_attempts} of 5.`}
                      {' '}Use the override only after confirming with the customer by phone.
                    </p>
                    {mode === 'deliver' ? (
                      <ReasonForm
                        label="How did you confirm the customer received the order?"
                        placeholder="e.g. Phoned customer at 14:20, confirmed received; phone battery was dead"
                        reason={reason} setReason={setReason} busy={busy}
                        confirmLabel="Mark delivered"
                        onCancel={() => setMode(null)}
                        onConfirm={() => run(() => api.markDelivered(order.id, reason))}
                      />
                    ) : (
                      <button className="btn btn-ghost" onClick={() => setMode('deliver')}>Mark delivered (override)…</button>
                    )}
                  </>
                )}
              </section>
            )}

            {/* ---- Customer & items ------------------------------------------- */}
            <section className="panel">
              <h3>Customer &amp; delivery</h3>
              {order.customer ? (
                <p><strong>{order.customer.name}</strong> · <a href={`tel:${order.customer.phone}`}>{order.customer.phone}</a></p>
              ) : (
                <p className="muted">The customer deleted their account. Amounts and items are kept as financial records.</p>
              )}
              <p>{order.delivery_address} · {order.village_zone}</p>
              {order.latitude && (
                <a href={`https://maps.google.com/?q=${order.latitude},${order.longitude}`} target="_blank" rel="noreferrer">Open GPS pin in maps</a>
              )}
              {order.customer_notes && <p className="note">“{order.customer_notes}”</p>}
            </section>

            <section className="panel">
              <h3>Items</h3>
              <table className="table compact">
                <tbody>
                  {order.order_items.map((i) => (
                    <tr key={i.sku}>
                      <td>{i.quantity} ×</td>
                      <td>{i.name}<div className="muted small">{i.sku}</div></td>
                      <td className="num">{formatNAD(i.line_total)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr><td colSpan={2}>Goods estimate</td><td className="num">{formatNAD(order.goods_estimate)}</td></tr>
                  <tr><td colSpan={2}>Delivery fee</td><td className="num">{formatNAD(order.delivery_fee)}</td></tr>
                  <tr className="total"><td colSpan={2}>Total</td><td className="num">{formatNAD(order.total_amount)}</td></tr>
                </tfoot>
              </table>
            </section>

            {/* ---- History --------------------------------------------------- */}
            <section className="panel">
              <h3>History</h3>
              <ul className="timeline">
                {[
                  ...order.order_status_history.map((h) => ({ at: h.created_at, text: ORDER_STATUS[h.status]?.label ?? h.status })),
                  ...order.audit.map((a) => ({
                    at: a.created_at,
                    text: `${AUDIT_ACTION[a.action] ?? a.action} by ${a.actor?.name ?? 'admin'}${a.details?.reason ? ` — “${a.details.reason}”` : ''}${a.details?.driver_name ? ` — ${a.details.driver_name}` : ''}`,
                  })),
                ].sort((x, y) => new Date(x.at) - new Date(y.at)).map((e, i) => (
                  <li key={i}><span className="muted small">{formatDateTime(e.at)}</span> {e.text}</li>
                ))}
              </ul>
              {order.cancelled_reason && <p className="note">Cancelled: “{order.cancelled_reason}”</p>}
            </section>

            {canCancel && (
              <section className="panel">
                {mode === 'cancel' ? (
                  <ReasonForm
                    label="Why is this order being cancelled?"
                    placeholder="e.g. Customer asked to cancel by phone"
                    reason={reason} setReason={setReason} busy={busy}
                    confirmLabel="Cancel order" danger
                    onCancel={() => setMode(null)}
                    onConfirm={() => run(() => api.cancelOrder(order.id, reason))}
                  />
                ) : (
                  <button className="btn btn-danger-ghost" onClick={() => setMode('cancel')}>Cancel order…</button>
                )}
              </section>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

function ReasonForm({ label, placeholder, reason, setReason, busy, confirmLabel, danger, onCancel, onConfirm }) {
  return (
    <div className="reason-form">
      <label>{label}</label>
      <textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder={placeholder} maxLength={300} rows={3} autoFocus />
      <div className="actions">
        <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy || reason.trim().length < 3} onClick={onConfirm}>{confirmLabel}</button>
        <button className="btn btn-ghost" onClick={onCancel} disabled={busy}>Back</button>
      </div>
    </div>
  );
}
