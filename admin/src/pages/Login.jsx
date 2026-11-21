import React, { useState } from 'react';
import { supabase } from '../lib/supabase';

function normalizePhone(input) {
  let d = input.replace(/\D/g, '');
  if (d.startsWith('264')) d = d.slice(3);
  if (d.startsWith('0')) d = d.slice(1);
  return /^[0-9]{8,9}$/.test(d) ? `+264${d}` : null;
}

export default function Login() {
  const [phoneInput, setPhoneInput] = useState('');
  const [phone, setPhone] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const send = async (e) => {
    e.preventDefault();
    const p = normalizePhone(phoneInput);
    if (!p) return setError('Enter a Namibian mobile number, e.g. 081 234 5678.');
    setBusy(true); setError(null);
    const { error: err } = await supabase.auth.signInWithOtp({ phone: p, options: { shouldCreateUser: false } });
    setBusy(false);
    if (err) return setError(err.message);
    setPhone(p);
  };

  const verify = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    const { error: err } = await supabase.auth.verifyOtp({ phone, token: code, type: 'sms' });
    setBusy(false);
    if (err) setError('Incorrect or expired code.');
  };

  return (
    <div className="login">
      <form className="card login-card" onSubmit={phone ? verify : send}>
        <h1>Osona Delivery</h1>
        <p className="muted">Store &amp; operations admin</p>
        {!phone ? (
          <>
            <label htmlFor="phone">Mobile number</label>
            <input id="phone" value={phoneInput} onChange={(e) => setPhoneInput(e.target.value)} placeholder="081 234 5678" autoFocus />
            <button className="btn btn-primary" disabled={busy || !phoneInput}>{busy ? 'Sending…' : 'Send SMS code'}</button>
          </>
        ) : (
          <>
            <label htmlFor="code">Code sent to {phone}</label>
            <input id="code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} maxLength={6} inputMode="numeric" autoFocus />
            <button className="btn btn-primary" disabled={busy || code.length !== 6}>{busy ? 'Checking…' : 'Sign in'}</button>
            <button type="button" className="link" onClick={() => { setPhone(null); setCode(''); }}>Use a different number</button>
          </>
        )}
        {error && <p className="error-text">{error}</p>}
        <p className="muted small">Only registered admin accounts can sign in.</p>
      </form>
    </div>
  );
}
