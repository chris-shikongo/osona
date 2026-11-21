import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Empty, ErrorBanner, Pill } from '../components/ui.jsx';

const STATUS_TONE = { available: 'green', on_delivery: 'blue', offline: 'grey' };
const STATUS_LABEL = { available: 'Available', on_delivery: 'On delivery', offline: 'Offline' };
const EMPTY_FORM = { name: '', phone: '', vehicle_type: 'scooter', plate_number: '' };

function normalizePhone(input) {
  let d = input.replace(/\D/g, '');
  if (d.startsWith('264')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return /^[0-9]{8,9}$/.test(d) ? `+264${d}` : null;
}

export default function RidersPage() {
  const [drivers, setDrivers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setDrivers((await api.drivers()).drivers);
      setError(null);
    } catch (e) { setError(e); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const add = async (e) => {
    e.preventDefault();
    const phone = normalizePhone(form.phone);
    if (!phone) return setError(new Error('Enter the rider’s Namibian mobile number, e.g. 081 234 5678.'));
    setSaving(true);
    try {
      await api.createDriver({ ...form, phone, plate_number: form.plate_number || undefined });
      setForm(EMPTY_FORM);
      await load();
    } catch (err) { setError(err); } finally { setSaving(false); }
  };

  const setStatus = async (d, status) => {
    try { await api.updateDriver(d.id, { status }); await load(); } catch (e) { setError(e); }
  };

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Riders</h1>
          <p className="muted">Only riders marked “Available” or “On delivery” can be assigned to orders. Set riders to “Offline” at the end of their shift.</p>
        </div>
      </header>
      <ErrorBanner error={error} onClose={() => setError(null)} />

      <form className="card form-row" onSubmit={add}>
        <input placeholder="Full name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} />
        <input placeholder="Mobile, e.g. 081 234 5678" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required />
        <select value={form.vehicle_type} onChange={(e) => setForm({ ...form, vehicle_type: e.target.value })}>
          <option value="scooter">Scooter</option>
          <option value="motorbike">Motorbike</option>
        </select>
        <input placeholder="Plate number (optional)" value={form.plate_number} onChange={(e) => setForm({ ...form, plate_number: e.target.value })} />
        <button className="btn btn-primary" disabled={saving}>{saving ? 'Adding…' : 'Add rider'}</button>
      </form>

      {loading ? <Empty>Loading…</Empty> : drivers.length === 0 ? <Empty>No riders yet. Add your first rider above.</Empty> : (
        <div className="card table-wrap">
          <table className="table">
            <thead>
              <tr><th>Name</th><th>Phone</th><th>Vehicle</th><th className="num">Open orders</th><th>Status</th><th>Change status</th></tr>
            </thead>
            <tbody>
              {drivers.map((d) => (
                <tr key={d.id}>
                  <td><strong>{d.name}</strong></td>
                  <td><a href={`tel:${d.phone}`}>{d.phone}</a></td>
                  <td>{d.vehicle_type}{d.plate_number ? ` · ${d.plate_number}` : ''}</td>
                  <td className="num">{d.open_orders}</td>
                  <td><Pill tone={STATUS_TONE[d.status]}>{STATUS_LABEL[d.status]}</Pill></td>
                  <td>
                    <select value={d.status} onChange={(e) => setStatus(d, e.target.value)} aria-label={`Status for ${d.name}`}>
                      {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
