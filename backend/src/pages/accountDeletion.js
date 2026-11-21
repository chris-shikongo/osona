const config = require('../config');

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Public page for the Google Play "delete account" link. Plain HTML, no scripts.
function accountDeletionPage() {
  const { email, phone } = config.support;
  const contact = [
    email && `email <a href="mailto:${escape(email)}?subject=Delete%20my%20Osona%20Delivery%20account">${escape(email)}</a>`,
    phone && `phone or WhatsApp <a href="tel:${escape(phone)}">${escape(phone)}</a>`,
  ].filter(Boolean).join(', or ') || 'contact the Osona Delivery team';
  const privacy = config.privacyUrl ? `<p>Read more in our <a href="/privacy">privacy notice</a>.</p>` : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Delete your Osona Delivery account</title>
<style>
  body { font-family: system-ui, sans-serif; max-width: 640px; margin: 0 auto; padding: 24px 16px; line-height: 1.5; color: #1a1a1a; background: #fff; }
  h1 { color: #0B6E4F; font-size: 1.5rem; }
  h2 { font-size: 1.1rem; margin-top: 1.5rem; }
  a { color: #0B6E4F; }
</style>
</head>
<body>
<h1>Delete your Osona Delivery account</h1>

<h2>In the app</h2>
<ol>
  <li>Open Osona Delivery and sign in with your phone number.</li>
  <li>Tap <strong>My orders</strong>, then <strong>Delete my account</strong> at the bottom of the list.</li>
  <li>Type <strong>DELETE</strong> and confirm.</li>
</ol>
<p>If an order is still on its way, finish or cancel it first.</p>

<h2>Without the app</h2>
<p>If you can no longer open the app, ${contact} from the phone number you signed up with. We will delete your account within 30 days and tell you when it is done.</p>

<h2>What is deleted, and what is kept</h2>
<ul>
  <li><strong>Deleted straight away:</strong> your name, phone number, address, map pin, notification settings, payment screenshots and till receipt photos. The address, notes and payment reference are also removed from your past orders.</li>
  <li><strong>If you stop using the service:</strong> accounts with no order for 12 months are deleted automatically, in the same way.</li>
  <li><strong>Kept:</strong> the amounts, items and dates of past orders, no longer linked to you, for as long as the law requires us to keep financial records.</li>
</ul>
${privacy}
</body>
</html>`;
}

module.exports = { accountDeletionPage };
