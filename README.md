<<<<<<< HEAD
# Osona Village Delivery App — Phase 1 Build

Grocery ordering and scooter delivery for ~11,000 Osona Village residents, fulfilled from Woermann Brock.

| Layer | Technology | Folder |
|---|---|---|
| Database, Auth (SMS OTP), File Storage | Supabase (PostgreSQL) | `supabase/` |
| Order & payment-proof API | Node.js 20+ / Express | `backend/` |
| Customer & rider mobile app (Android & iOS) | React Native (Expo SDK 52) | `mobile/` |
| Store & operations admin dashboard (web) | React + Vite | `admin/` |

---

## 1. How the pieces fit

```
Mobile app ──(anon key, RLS)──────────────► Supabase: read catalogue, zones, own profile & orders
     │                                         ▲
     └──(Bearer JWT)──► Express API ──(service role)──┘  create orders, upload payment proof
                              ▲
Admin dashboard ──(Bearer JWT)┘  /api/admin/*: verify payments, assign riders, catalogue, reports
```

**Controls built in:**

- **Server-side pricing.** The app sends only `product_id` and `quantity`. Postgres function `create_order()` re-prices every line from the catalogue in one transaction. A customer cannot change prices or totals.
- **Read-only clients.** Customers can read only their own orders. Insert, update and delete are revoked on all order tables, so every change goes through the API.
- **Lifecycle enforcement.** A database trigger blocks invalid status jumps:
  - `accepted_shopping` requires a verified payment and an assigned driver.
  - `out_for_delivery` requires the store receipt photo.
  - `delivered` and `cancelled` are final.
- **Audit trail.** Every status change is written to `order_status_history`, which supports dispute resolution.
- **Upload safety.** The API checks file contents (magic bytes), not file names. Allowed types are JPG, PNG, WEBP and PDF, up to 5 MB. Files go to a private bucket and are shown to users through signed links that expire after 10 minutes.
- **Identity integrity.** The phone number on a profile must match the phone number verified by OTP. Customers cannot give themselves a driver or admin role.

**Admin controls:**

- **One transaction per decision.** Verify, reject, assign and cancel each run as a single database function. It checks the admin's role, checks the order is in the right state, makes the change and writes the audit record together.
- **Segregation of duties.** An admin cannot verify payment on an order they placed themselves; a second admin must do it.
- **Reasons are mandatory.** Rejecting a payment or cancelling an order requires a written reason. The customer sees the rejection reason and can resubmit proof.
- **Confirmation before verifying.** The dashboard asks the admin to confirm the amount and reference were seen on the bank or eWallet statement.
- **Refund flag.** Cancelling an order that was already paid flags a refund as due. Refunds due appear on the daily report.
- **Append-only audit log.** `admin_audit_log` records who did what and when, including price changes before and after. It cannot be edited or deleted, even by the backend.
- **All-or-nothing price imports.** If any row in an uploaded price list is invalid, nothing is changed and every problem row is listed for correction.

**Rider & delivery controls:**

- **One app, two modes.** A phone number the store manager registered as a rider opens the app in rider mode; everyone else gets the shop.
- **Riders see only their own orders**, and never payment details, screenshots or the delivery code.
- **No dispatch without the receipt.** "Out for Delivery" requires a photo of the Woermann Brock till slip and its total. The difference from the estimate is shown to the customer, the rider and the admin.
- **Delivery code.** At dispatch the customer gets a 4-digit code in the app and by notification. The rider must enter it to mark the order delivered. After 5 wrong codes the order locks; only an admin can close it, with a written reason, and that override is audited.
- **Photo retention.** Payment screenshots and till-slip photos are deleted automatically 12 months after upload (set by `PHOTO_RETENTION_MONTHS`), matching the privacy notice. Photos of orders still open are never deleted. Amounts, references and history are kept, and each run is recorded in `retention_log`.
- **Account deletion.** Customers delete their own account from **My orders › Delete my account** (refused while an order is open). Their photos, profile, push tokens, and the address, map pin, notes and payment reference on past orders are removed; amounts and items stay as financial records, no longer linked to anyone. Each deletion is counted in `account_deletion_log`, which holds no personal data. Riders and admins are removed by the operator. The public page `/account-deletion` explains this for people who can no longer open the app; for them, an admin finds the customer by phone number on the dashboard's **Customers** page and deletes the account with a written reason, recorded in the audit log. Customers with no order for 12 months (set by `INACTIVE_ACCOUNT_MONTHS`), and no sign-up in that time, are deleted the same way by a daily job; open orders, riders and admins are never touched. Each deletion is logged as `customer_request`, `admin_request` or `inactive`.
- **Rider status is automatic.** A rider with an order on the road is "On delivery" and cannot go off shift until it is delivered.

### Order lifecycle

| Status (DB value) | Shown to customer | Gate to enter |
|---|---|---|
| `pending_payment_verification` | Pending Payment Verification | Order created |
| `accepted_shopping` | Order Accepted & Shopping in Progress | `payment_status = verified` and driver assigned |
| `out_for_delivery` | Out for Delivery (Scooter Dispatched) | `receipt_url` (store receipt photo) attached |
| `delivered` | Delivered | From `out_for_delivery` only |

Payment status runs separately: `awaiting_proof` → `pending_verification` → `verified` / `rejected`. A rejected payment can be resubmitted.

### Changes from the original spec (and why)

- **`Orders.items[]` became an `order_items` table.** Each line stores a price snapshot, which gives correct historical receipts, reporting and stock analysis.
- **`village_zone` sets the delivery fee.** It links to a `delivery_zones` table, so management can change tariffs without an app release.
- **`final_goods_amount` was added to orders.** It holds the actual till-slip total, to reconcile against the estimate.

---

## 2. Setup — step by step

### Step 1: Supabase project
1. Create a project at supabase.com (choose the region closest to Namibia, e.g. `eu-west` or `af-south` if available).
2. Open **SQL Editor**, paste `supabase/schema.sql`, and run it.
3. Under **Authentication → Providers → Phone**, enable Phone sign-in and connect an SMS provider (Twilio, MessageBird or Vonage). Confirm the provider delivers to MTC and TN Mobile numbers.
4. Under **Project Settings → API**, copy:
   - the **Project URL**
   - the **anon key**, for the mobile app
   - the **service role key**, for the backend only
5. Create the two admins (+264852303030 and +264814303030): both register through the mobile app with those phones, then run `supabase/setup_admins.sql` in the SQL Editor. Two admins are needed because payment verification on an admin's own order needs another admin.
6. Load products by uploading the Woermann Brock price list as a CSV on the admin dashboard's **Catalogue** page (a template is downloadable there).

### Step 2: Backend API
```bash
cd backend
cp .env.example .env        # fill in Supabase keys and payee bank / eWallet details
                            # set CORS_ORIGINS to the admin dashboard's web address
npm install
npm test                    # 59 integration tests
npm start                   # http://localhost:8080/health
```
Deploy to any Node host (Render, Railway, Fly.io, Azure App Service). Put it behind HTTPS.

Set `PRIVACY_URL` to the public web page holding the privacy notice, and `SUPPORT_EMAIL` / `SUPPORT_PHONE`. The app's privacy links open `https://<backend>/privacy`, which redirects to `PRIVACY_URL`, so the notice can move without a new app release. Use `https://<backend>/account-deletion` as the account deletion link in Google Play Console.

The server deletes photos older than 12 months once a day by itself. If your host restarts servers often or runs several copies, you can instead set `PHOTO_RETENTION_JOB=off` and schedule `npm run purge-photos` daily with the host's cron feature. The inactive-account clean-up works the same way: `ACCOUNT_CLEANUP_JOB=off` and `npm run delete-inactive-accounts`.

### Step 3: Mobile app
```bash
cd mobile
cp .env.example .env        # Supabase URL, anon key, API URL
npm install
npx expo install --fix      # aligns native package versions with the installed Expo SDK
npx expo start              # scan the QR code with Expo Go on an Android phone
```
For store builds: `npx eas build -p android` (and `-p ios`).

**Push notifications** need an Expo (EAS) project: run `npx eas init`, then put the project ID in `mobile/app.json` under `extra.eas.projectId` (it currently says `REPLACE-WITH-EAS-PROJECT-ID`). Notifications only arrive on real phones, not simulators. Until this is set, the app works normally without notifications.

**Live tracking** uses Supabase Realtime. `schema.sql` adds the `orders` table to Realtime automatically; check it is ticked under **Database → Publications → supabase_realtime**.

### Step 4: Admin dashboard
```bash
cd admin
cp .env.example .env        # Supabase URL, anon key, API URL
npm install
npm run dev                 # http://localhost:5173
npm run build               # static site in admin/dist/
```
Host `admin/dist/` on any static host (Netlify, Vercel, Cloudflare Pages, Azure Static Web Apps) over HTTPS. Admins sign in with their phone number and an SMS code; only accounts with the admin role get in. Screenshots with sample data are in `admin/screenshots/`.

### Step 5: Re-run database tests (optional)
```bash
cd supabase/tests && npm install && npm test
```
This runs the schema on an in-process PostgreSQL engine. It checks pricing, error handling, every lifecycle gate, the audit trail, the row-level security rules, every admin rule, every rider and delivery-code rule, the photo retention rules and the account deletion rules.

---

## 3. API reference

All `/api/orders` routes need the header `Authorization: Bearer <supabase access token>`.

| Method & path | Purpose | Body |
|---|---|---|
| `GET /api/payment-info` | Payee bank / eWallet details for checkout | — |
| `POST /api/orders/quote` | Server-confirmed estimate | `{ items: [{ product_id, quantity }] }` |
| `POST /api/orders` | Create order → returns `OSN-####` reference | `{ items, payment_method, customer_notes? }` |
| `POST /api/orders/:id/payment-proof` | Upload screenshot and/or SMS reference | multipart: `proof` (file), `payment_reference` (text) |
| `GET /api/orders` | The customer's orders, newest first | `?page=` |
| `GET /api/orders/:id` | Order, items, status history, rider, receipt photo link; delivery code while on the road | — |
| `POST /api/me/push-token` / `DELETE` | Register / remove this device for notifications | `{ token, platform }` |
| `DELETE /api/me` | Delete the customer's own account (409 `OPEN_ORDERS` while an order is open) | `{ confirm: "DELETE" }` |

Public pages, no sign-in: `GET /privacy` (redirects to `PRIVACY_URL`) and `GET /account-deletion` (how to delete an account, with or without the app).

`payment_method` is one of `fnb_ewallet`, `easywallet`, `paypulse` or `eft`.

### Admin routes
All `/api/admin` routes need a signed-in user whose role is `admin`.

| Method & path | Purpose |
|---|---|
| `GET /api/admin/me` | Confirms admin access |
| `GET /api/admin/orders?view=payments\|to_assign\|active\|all&status=&q=&page=` | Order queues; `q` is an order number (`1001` or `OSN-1001`) |
| `GET /api/admin/orders/:id` | Order detail, proof screenshot link, items, history and audit entries |
| `POST /api/admin/orders/:id/verify-payment` | Mark payment verified |
| `POST /api/admin/orders/:id/reject-payment` | `{ reason }`: reject; customer can resubmit |
| `POST /api/admin/orders/:id/assign-driver` | `{ driver_id }`: assign or change rider; moves order to Shopping in Progress |
| `POST /api/admin/orders/:id/cancel` | `{ reason }`: cancel; returns `refund_due` |
| `GET /api/admin/drivers` / `POST` / `PATCH /:id` | List (with open orders), add, update riders |
| `GET /api/admin/categories` | Product categories |
| `GET /api/admin/products?q=&category=&page=` / `PATCH /:id` | List and edit products |
| `POST /api/admin/products/import` | multipart `file`: CSV price list (sku, name, category, price, in_stock) |
| `GET /api/admin/reports/daily?date=YYYY-MM-DD` | Daily cash-up report (defaults to today, Namibian time) |
| `POST /api/admin/orders/:id/mark-delivered` | `{ reason }`: close a delivery the code could not confirm |
| `GET /api/admin/customers?phone=` | Find a customer by phone (`081 234 5678`, `26481…` or `+26481…`), with order counts |
| `DELETE /api/admin/customers/:id` | `{ reason }`: delete a customer's account at their request; audited |

### Rider routes
All `/api/rider` routes need a signed-in user whose phone number is registered as a rider. The first call links the login to the rider record.

| Method & path | Purpose |
|---|---|
| `GET /api/rider/me` | Rider record and status |
| `PATCH /api/rider/me/status` | `{ status: available \| offline }`: start or end a shift |
| `GET /api/rider/orders` | This rider's open orders |
| `GET /api/rider/orders/:id` | Order detail with shopping list, customer phone, address and GPS pin |
| `POST /api/rider/orders/:id/dispatch` | multipart `receipt` (photo) + `final_goods_amount`: Out for Delivery; sends the customer their code |
| `POST /api/rider/orders/:id/confirm-delivery` | `{ code }`: Delivered; 422 with `attempts_left` if wrong |

**Error format:** `{ "error": { "code": "ITEM_UNAVAILABLE", "message": "…", "details": [...] } }`

---

## 4. Roadmap to launch — step by step

### Step 0: Save the code ✅ Done
The code is on GitHub at `nicanoralbert-wq/osona-delivery`.

### Step 1: Sign off the business inputs
Nothing technical can go live without these.
- [ ] **Woermann Brock agreement:** permission to sell their products in the app, and a product list as a spreadsheet (SKU, name, category, price, in stock). Confirm how often prices change.
- [ ] **Delivery fees per area:** confirm or replace the placeholders (Central N$15, North and South N$20, Outer N$30).
- [ ] **Payment accounts:** bank account (name, bank, account number, branch code) and the eWallet number customers pay into.
- [ ] **Payment verifier:** the staff member who checks eWallet/EFT payments, and their working hours.
- [ ] **Riders:** names, phone numbers and vehicle type for at least 2 riders.
- [ ] **How riders pay at the till:** a cash float, a store account, or a company card, and how it is reconciled each day.
- [ ] **Settling the difference:** the customer pays the estimate, but the till total can be higher or lower. Decide how refunds and top-ups are handled (e.g. eWallet refund the same day; small amounts carried as credit).
- **Done when:** all seven are written down and approved.

### Step 2: Set up accounts and services
| # | Action | Owner |
|---|---|---|
| 2.1 | Create a Supabase project and run `supabase/schema.sql` in the SQL Editor | Developer |
| 2.2 | Open an SMS account (Twilio, MessageBird or Vonage) and connect it under Supabase → Authentication → Phone | Client + developer |
| 2.3 | Send test codes to one MTC number and one TN Mobile number | Client |
| 2.4 | Upload the Woermann Brock price list (CSV) on the admin dashboard's Catalogue page | Client + developer |
| 2.5 | Enter payment account details in `backend/.env` and update the delivery fees | Developer |
| 2.6 | Deploy the backend (e.g. Render or Railway) and confirm `/health` responds | Developer |
| 2.7 | Deploy the admin dashboard as a static site and add its address to `CORS_ORIGINS` | Developer |
| 2.8 | Both admins (+264852303030, +264814303030) register in the mobile app; then run `supabase/setup_admins.sql` | Client + developer |
| 2.9 | Create the Expo project (`npx eas init`) and put its ID in `mobile/app.json` for notifications | Developer |
| 2.10 | Add riders on the dashboard; each rider signs in to the app with that phone number | Client |

- **Done when:** you can sign in on a phone, browse real products and place a test order.

### Step 3: Build the admin dashboard ✅ Built (`admin/`)
- **Payment queue:** orders awaiting verification, oldest first, with screenshot, SMS reference, amount and customer.
- **Verify or reject:** verify after confirming the statement; rejection requires a reason, and the customer can resubmit.
- **Assign riders:** paid orders waiting for a rider; choose from available riders, with each rider's open orders shown.
- **Riders:** add riders and set them available, on delivery or offline.
- **Catalogue:** edit prices, mark items out of stock, upload a CSV price list.
- **Daily report:** orders, expected vs. verified payments, amounts not yet verified, delivery fees, refunds due, receipt variance. Printable.
- **Still to do:** confirm on a live Supabase project that a test order can be verified and assigned (part of Step 2).

### Step 4: Build the rider screens ✅ Built (rider mode in `mobile/`)
- **Rider home:** shift switch (on/off) and the rider's orders, split into "To shop" and "On the way".
- **Rider order:** call the customer, open the address or GPS pin in maps, tick off the shopping list.
- **Dispatch:** photograph the till receipt, enter its total, confirm; the customer gets their delivery code.
- **Delivered:** enter the customer's 4-digit code.
- **Customer tracking:** "My orders" list and a live tracking screen with the 4 steps, rider name and call button, delivery code, receipt photo and estimate-vs-receipt difference. A rejected payment can be resent from the same screen.
- **Notifications** to customers on payment confirmed or rejected, shopping started, out for delivery (with the code), delivered and cancelled; to riders when an order is assigned.
- **Admin dashboard:** receipt photo, difference to settle, wrong-code count, and "Mark delivered (override)" with a reason.
- **Still to do:** run a test order end to end on real phones (needs Step 2).

### Step 5: Pilot
- Start with 30–50 households in one area, for 2 weeks.
- Track weekly:
  - orders per day
  - time from payment to delivery
  - difference between estimated and actual till totals
  - rejected payments
  - customer complaints
- Fix the issues found before opening to all of Osona.
- **Done when:** pilot results are reviewed and a go/no-go decision is made.

### Step 6: Publish to the app stores
- **Google Play first,** as most residents are likely on Android (one-time US$25 developer fee).
- **Apple App Store second** (US$99 per year; review takes longer).
- Before submitting, publish the privacy notice at `PRIVACY_URL`. In-app privacy links and account deletion are built; enter `https://<backend>/account-deletion` as the deletion link in Play Console.
=======
# osona
>>>>>>> c211654dc5578e4291cd785b677af3b4c41c3d47
