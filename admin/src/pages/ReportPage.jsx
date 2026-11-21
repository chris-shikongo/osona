import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { formatNAD, ORDER_STATUS, todayInWindhoek } from '../lib/format';
import { Empty, ErrorBanner } from '../components/ui.jsx';

export default function ReportPage({ refreshKey }) {
  const [date, setDate] = useState(todayInWindhoek());
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.dailyReport(date).then((r) => { setReport(r.report); setError(null); }).catch(setError);
  }, [date, refreshKey]);

  // Verified payments can include paid-then-cancelled orders, so sum the open amounts directly.
  const unreconciled = report ? Number(report.awaiting_verification) + Number(report.awaiting_proof) : 0;

  return (
    <section>
      <header className="page-head">
        <div>
          <h1>Daily report</h1>
          <p className="muted">Orders placed on the selected day (Namibian time). Use it for the end-of-day cash-up against the bank and eWallet statements.</p>
        </div>
        <div className="actions">
          <input type="date" value={date} max={todayInWindhoek()} onChange={(e) => setDate(e.target.value)} />
          <button className="btn btn-ghost" onClick={() => window.print()}>Print</button>
        </div>
      </header>
      <ErrorBanner error={error} />

      {!report ? <Empty>Loading…</Empty> : (
        <>
          <div className="tiles">
            <Tile label="Orders placed" value={report.orders_total} />
            <Tile label="Expected payments" value={formatNAD(report.expected_payments)} hint="All orders not cancelled" />
            <Tile label="Verified payments" value={formatNAD(report.verified_payments)} tone="good" />
            <Tile label="Not yet verified" value={formatNAD(unreconciled)} tone={unreconciled > 0 ? 'warn' : undefined}
              hint={`${formatNAD(report.awaiting_verification)} proof submitted · ${formatNAD(report.awaiting_proof)} no proof yet`} />
            <Tile label="Delivery fees (verified)" value={formatNAD(report.delivery_fees_verified)} />
            <Tile label="Refunds due" value={report.refunds_due} tone={report.refunds_due > 0 ? 'bad' : undefined} hint="Paid orders that were cancelled" />
            <Tile label="Receipt vs estimate" value={formatNAD(report.receipt_variance)}
              hint="Actual till totals minus estimates (delivered orders with a receipt)" />
          </div>

          <div className="card">
            <h3>Orders by status</h3>
            <table className="table compact">
              <tbody>
                {Object.entries(ORDER_STATUS).map(([k, v]) => (
                  <tr key={k}><td>{v.label}</td><td className="num">{report.orders_by_status[k] ?? 0}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

function Tile({ label, value, hint, tone }) {
  return (
    <div className={`tile ${tone ? `tile-${tone}` : ''}`}>
      <div className="tile-label">{label}</div>
      <div className="tile-value">{value}</div>
      {hint && <div className="tile-hint">{hint}</div>}
    </div>
  );
}
