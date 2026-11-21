import React, { useState } from 'react';
import { api } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { ErrorBanner, Pill } from '../components/ui.jsx';

/**
 * Look up a customer by phone number and, at their request, delete their account
 * (e.g. they can no longer open the app). Customers who can open the app should
 * use My orders › Delete my account themselves.
 */
export default function CustomersPage() {
  const [phone, setPhone] = useState('');
  const [customer, setCustomer] = useState(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [reason, setReason] = useState('');
  const [typedPhone, setTypedPhone] = useState('');
  const [busy, setBusy] = useState(false);

  const search = async (e) => {
    e.preventDefault();
    setSearching(true);
    setError(null);
    setDone(null);
    setCustomer(null);
    setDeleting(false);
    try {
      setCustomer((await api.findCustomer(phone)).customer);
    } catch (err) { setError(err); } finally { setSearching(false); }
  };

  const digits = (s) => s.replace(/\D/g, '').slice(-8);
  const phoneConfirmed = customer && digits(typedPhone).length === 8 && digits(typedPhone) === digits(customer.phone);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteCustomer(customer.id, reason.trim());
      setDone(`The account for ${customer.phone} has been deleted. Past order amounts are kept, no longer linked to anyone.`);
      setCustomer(null);
      setPhone('');
      setReason('');
      setTypedPhone('');
      setDeleting(false);
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const blocked = customer && (customer.role !== 'customer' || customer.is_rider || customer.open_orders > 0);

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Customers</h1>
          <p className="muted">
            Find a customer by phone number. Delete an account only when the customer asks and cannot do it in the app
            (My orders › Delete my account). Every deletion is recorded with your name and reason.
          </p>
        </div>
      </header>
      <ErrorBanner error={error} onClose={() => setError(null)} />
      {done && <div className="banner banner-ok" role="status">{done}</div>}

      <form className="card toolbar" onSubmit={search}>
        <input placeholder="Mobile, e.g. 081 234 5678" value={phone} onChange={(e) => setPhone(e.target.value)} required />
        <button className="btn btn-primary" disabled={searching || !phone.trim()}>{searching ? 'Searching…' : 'Find customer'}</button>
      </form>

      {customer && (
        <div className="card">
          <h2>{customer.name}</h2>
          <dl className="facts">
            <dt>Phone</dt><dd>{customer.phone}</dd>
            <dt>Address</dt><dd>{customer.address} · {customer.village_zone}</dd>
            <dt>Signed up</dt><dd>{formatDateTime(customer.created_at)}</dd>
            <dt>Orders</dt><dd>{customer.orders}{customer.last_order_at ? `, last on ${formatDateTime(customer.last_order_at)}` : ''}</dd>
            <dt>Open orders</dt><dd>{customer.open_orders > 0 ? <Pill tone="amber">{customer.open_orders} open</Pill> : 'None'}</dd>
          </dl>

          {customer.role === 'admin' && <p className="note">This is an admin account. It cannot be deleted here.</p>}
          {customer.is_rider && <p className="note">This number is registered as a rider. Rider accounts cannot be deleted here.</p>}
          {customer.role === 'customer' && !customer.is_rider && customer.open_orders > 0 && (
            <p className="note">This customer has an order that is not finished. Deliver or cancel it before deleting the account.</p>
          )}

          {!blocked && !deleting && (
            <div className="actions">
              <button className="btn btn-danger-ghost" onClick={() => setDeleting(true)}>Delete account…</button>
            </div>
          )}

          {!blocked && deleting && (
            <div className="reason-form">
              <p className="small">
                This deletes the customer’s name, phone number, address, map pin, photos and login straight away, and removes
                the address, notes and payment reference from past orders. Order amounts and items are kept. It cannot be undone.
              </p>
              <label>How did the customer ask, and when?</label>
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={3}
                placeholder="e.g. Phoned from 081 234 5678 on 17 Oct at 10:20; phone lost, cannot open the app" autoFocus />
              <label>Type the customer’s phone number to confirm</label>
              <input value={typedPhone} onChange={(e) => setTypedPhone(e.target.value)} placeholder={customer.phone} />
              <div className="actions">
                <button className="btn btn-danger" disabled={busy || reason.trim().length < 3 || !phoneConfirmed} onClick={remove}>
                  {busy ? 'Deleting…' : 'Delete account'}
                </button>
                <button className="btn btn-ghost" onClick={() => setDeleting(false)} disabled={busy}>Back</button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
