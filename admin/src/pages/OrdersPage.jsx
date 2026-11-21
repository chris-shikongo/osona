import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { formatDateTime, formatNAD, ORDER_STATUS, PAYMENT_METHOD, timeAgo } from '../lib/format';
import { Empty, ErrorBanner, OrderStatusPill, Pager, PaymentStatusPill } from '../components/ui.jsx';
import OrderDrawer from '../components/OrderDrawer.jsx';

const VIEW_INFO = {
  payments: {
    title: 'Payment queue',
    help: 'Customers have sent proof of payment. Check each one against the bank or eWallet statement, then verify or reject. Oldest first.',
    empty: 'No payments waiting for verification.',
  },
  to_assign: {
    title: 'Assign riders',
    help: 'Payment is verified. Assign a rider to start shopping. Oldest first.',
    empty: 'No paid orders waiting for a rider.',
  },
  active: { title: 'Open orders', help: 'Every order that is not yet delivered or cancelled.', empty: 'No open orders.' },
  all: { title: 'All orders', help: 'Search by order number or filter by status.', empty: 'No orders found.' },
};

export default function OrdersPage({ view, refreshKey, onChanged }) {
  const info = VIEW_INFO[view];
  const [data, setData] = useState({ orders: [], total: 0, page: 0, pageSize: 25 });
  const [page, setPage] = useState(0);
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [openId, setOpenId] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await api.orders({ view, page, status: view === 'all' ? status : undefined, q: query || undefined });
      setData(res);
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [view, page, status, query]);

  useEffect(() => { load(); }, [load, refreshKey]);

  const changed = () => { load(); onChanged(); };

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>{info.title}</h1>
          <p className="muted">{info.help}</p>
        </div>
        <button className="btn btn-ghost" onClick={load}>Refresh</button>
      </header>

      {view === 'all' && (
        <form className="toolbar" onSubmit={(e) => { e.preventDefault(); setPage(0); setQuery(search.trim()); }}>
          <input placeholder="Order number, e.g. OSN-1001" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select value={status} onChange={(e) => { setPage(0); setStatus(e.target.value); }}>
            <option value="">All statuses</option>
            {Object.entries(ORDER_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <button className="btn btn-ghost">Search</button>
          {query && <button type="button" className="link" onClick={() => { setSearch(''); setQuery(''); }}>Clear</button>}
        </form>
      )}

      <ErrorBanner error={error} />

      {loading ? <Empty>Loading…</Empty> : data.orders.length === 0 ? <Empty>{info.empty}</Empty> : (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Placed</th>
                <th>Customer</th>
                <th>Area</th>
                <th className="num">Total</th>
                <th>Payment</th>
                <th>Status</th>
                <th>Rider</th>
              </tr>
            </thead>
            <tbody>
              {data.orders.map((o) => (
                <tr key={o.id} className="clickable" onClick={() => setOpenId(o.id)}>
                  <td><strong>{o.reference}</strong></td>
                  <td title={formatDateTime(o.created_at)}>{timeAgo(o.created_at)}</td>
                  <td>{o.customer ? <>{o.customer.name}<div className="muted small">{o.customer.phone}</div></> : <span className="muted">Deleted account</span>}</td>
                  <td>{o.village_zone}</td>
                  <td className="num">{formatNAD(o.total_amount)}</td>
                  <td>
                    <PaymentStatusPill status={o.payment_status} />
                    <div className="muted small">{PAYMENT_METHOD[o.payment_method]}{o.payment_reference ? ` · ${o.payment_reference}` : ''}</div>
                  </td>
                  <td><OrderStatusPill status={o.order_status} /></td>
                  <td>{o.driver?.name ?? <span className="muted">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager page={data.page} pageSize={data.pageSize} total={data.total} onPage={setPage} />

      {openId && <OrderDrawer orderId={openId} onClose={() => setOpenId(null)} onChanged={changed} />}
    </section>
  );
}
