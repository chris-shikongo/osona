import React, { useCallback, useEffect, useState } from 'react';
import { supabase } from './lib/supabase';
import { api } from './lib/api';
import Login from './pages/Login.jsx';
import OrdersPage from './pages/OrdersPage.jsx';
import RidersPage from './pages/RidersPage.jsx';
import CataloguePage from './pages/CataloguePage.jsx';
import ReportPage from './pages/ReportPage.jsx';
import CustomersPage from './pages/CustomersPage.jsx';

const REFRESH_MS = 30_000;

const NAV = [
  { key: 'payments', label: 'Payment queue', countKey: 'payments' },
  { key: 'to_assign', label: 'Assign riders', countKey: 'to_assign' },
  { key: 'active', label: 'Open orders' },
  { key: 'all', label: 'All orders' },
  { key: 'riders', label: 'Riders' },
  { key: 'customers', label: 'Customers' },
  { key: 'catalogue', label: 'Catalogue' },
  { key: 'report', label: 'Daily report' },
];

function useHashTab() {
  const read = () => {
    const h = window.location.hash.replace('#', '');
    return NAV.some((n) => n.key === h) ? h : 'payments';
  };
  const [tab, setTab] = useState(read);
  useEffect(() => {
    const on = () => setTab(read());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return [tab, (t) => { window.location.hash = t; }];
}

export default function App() {
  const [session, setSession] = useState(undefined);
  const [admin, setAdmin] = useState(null);
  const [accessError, setAccessError] = useState(null);
  const [tab, setTab] = useHashTab();
  const [counts, setCounts] = useState({});
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) { setAdmin(null); return; }
    setAccessError(null);
    api.me().then(({ admin: a }) => setAdmin(a)).catch((e) => setAccessError(e));
  }, [session]);

  const loadCounts = useCallback(async () => {
    try {
      const [p, a] = await Promise.all([api.orders({ view: 'payments' }), api.orders({ view: 'to_assign' })]);
      setCounts({ payments: p.total, to_assign: a.total });
    } catch { /* counts are a convenience; page-level errors are shown elsewhere */ }
  }, []);

  useEffect(() => {
    if (!admin) return undefined;
    loadCounts();
    const t = setInterval(() => { loadCounts(); setRefreshKey((k) => k + 1); }, REFRESH_MS);
    return () => clearInterval(t);
  }, [admin, loadCounts]);

  if (session === undefined) return <div className="center muted">Loading…</div>;
  if (!session) return <Login />;
  if (accessError) {
    return (
      <div className="center">
        <div className="card narrow">
          <h2>No admin access</h2>
          <p>{accessError.status === 403 ? 'This phone number is not registered as an Osona Delivery admin.' : accessError.message}</p>
          <button className="btn btn-primary" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </div>
    );
  }
  if (!admin) return <div className="center muted">Checking access…</div>;

  const onChanged = () => { loadCounts(); setRefreshKey((k) => k + 1); };
  const isOrderView = ['payments', 'to_assign', 'active', 'all'].includes(tab);

  return (
    <div className="layout">
      <aside className="sidebar">
        <div className="brand">Osona Delivery<span>Admin</span></div>
        <nav>
          {NAV.map((n) => (
            <button key={n.key} className={`nav-item ${tab === n.key ? 'active' : ''}`} onClick={() => setTab(n.key)}>
              <span>{n.label}</span>
              {n.countKey && counts[n.countKey] > 0 && <span className="badge">{counts[n.countKey]}</span>}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="small">Signed in as <strong>{admin.name}</strong></div>
          <button className="link" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </aside>
      <main className="main">
        {isOrderView && <OrdersPage key={tab} view={tab} refreshKey={refreshKey} onChanged={onChanged} />}
        {tab === 'riders' && <RidersPage />}
        {tab === 'customers' && <CustomersPage />}
        {tab === 'catalogue' && <CataloguePage />}
        {tab === 'report' && <ReportPage refreshKey={refreshKey} />}
      </main>
    </div>
  );
}
