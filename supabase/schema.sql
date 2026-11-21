-- =============================================================================
-- Osona Village Delivery App — Supabase / PostgreSQL schema
-- Run in the Supabase SQL editor (or `supabase db push`) on a fresh project.
--
-- Design principles
--   * The server is the single source of truth for prices: clients never send
--     amounts. Orders are created only through create_order(), which re-prices
--     every line from the products table inside one transaction.
--   * Clients get READ access through Row Level Security. All order writes go
--     through the backend (service role), so customers cannot alter totals,
--     statuses or payment flags.
--   * Order status changes are validated by a trigger and logged to an audit
--     table, giving a full trail for dispute resolution.
-- =============================================================================

create extension if not exists pg_trgm;

-- ---------------------------------------------------------------------------
-- Enumerations
-- ---------------------------------------------------------------------------
create type user_role      as enum ('customer', 'driver', 'admin');
create type vehicle_type   as enum ('scooter', 'motorbike');
create type driver_status  as enum ('offline', 'available', 'on_delivery');
create type payment_method as enum ('fnb_ewallet', 'easywallet', 'paypulse', 'eft');
create type payment_status as enum ('awaiting_proof', 'pending_verification', 'verified', 'rejected');
create type order_status   as enum (
  'pending_payment_verification',  -- Pending Payment Verification
  'accepted_shopping',             -- Order Accepted & Shopping in Progress
  'out_for_delivery',              -- Out for Delivery (Scooter Dispatched)
  'delivered',                     -- Delivered
  'cancelled'
);

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Reference data
-- ---------------------------------------------------------------------------
create table public.delivery_zones (
  code          text primary key,
  name          text not null,
  delivery_fee  numeric(10,2) not null check (delivery_fee >= 0),
  active        boolean not null default true,
  sort_order    int not null default 0
);

create table public.categories (
  slug        text primary key,
  name        text not null,
  sort_order  int not null default 0
);

-- ---------------------------------------------------------------------------
-- Users (customer profile; id = Supabase auth user id)
-- ---------------------------------------------------------------------------
create table public.users (
  id            uuid primary key references auth.users(id) on delete cascade,
  phone         text not null unique check (phone ~ '^\+264[0-9]{8,9}$'),
  name          text not null check (char_length(trim(name)) between 2 and 80),
  address       text not null check (char_length(trim(address)) between 3 and 160),  -- street / plot number
  village_zone  text not null references public.delivery_zones(code),
  latitude      numeric(9,6) check (latitude  between -90  and 90),
  longitude     numeric(9,6) check (longitude between -180 and 180),
  role          user_role not null default 'customer',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create trigger users_updated_at before update on public.users
  for each row execute function public.set_updated_at();

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.users where id = auth.uid() and role = 'admin');
$$;

-- ---------------------------------------------------------------------------
-- Products (synced from the Woermann Brock product database)
-- ---------------------------------------------------------------------------
create table public.products (
  id              uuid primary key default gen_random_uuid(),
  sku             text not null unique,
  name            text not null,
  category        text not null references public.categories(slug),
  price           numeric(10,2) not null check (price >= 0),
  image_url       text,
  in_stock        boolean not null default true,
  last_synced_at  timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index products_category_idx on public.products (category) where in_stock;
create index products_name_trgm_idx on public.products using gin (name gin_trgm_ops);
create trigger products_updated_at before update on public.products
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Drivers (riders). Registered by an admin; user_id links the rider's own
-- login once the rider app is in use.
-- ---------------------------------------------------------------------------
create table public.drivers (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid unique references auth.users(id) on delete set null,
  name          text not null,
  phone         text not null unique,
  vehicle_type  vehicle_type not null default 'scooter',
  plate_number  text,
  status        driver_status not null default 'offline',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create trigger drivers_updated_at before update on public.drivers
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------
create table public.orders (
  id                     uuid primary key default gen_random_uuid(),
  order_number           bigint generated always as identity (start with 1001) unique,
  user_id                uuid not null references public.users(id),
  driver_id              uuid references public.drivers(id),

  -- delivery address snapshot (profile may change later)
  delivery_address       text not null,
  village_zone           text not null references public.delivery_zones(code),
  latitude               numeric(9,6),
  longitude              numeric(9,6),

  goods_estimate         numeric(10,2) not null check (goods_estimate >= 0),
  delivery_fee           numeric(10,2) not null check (delivery_fee >= 0),
  total_amount           numeric(10,2) generated always as (goods_estimate + delivery_fee) stored,
  final_goods_amount     numeric(10,2) check (final_goods_amount >= 0),  -- from the store cash receipt

  payment_method         payment_method not null,
  payment_reference      text check (char_length(payment_reference) <= 64),
  payment_status         payment_status not null default 'awaiting_proof',
  order_status           order_status   not null default 'pending_payment_verification',

  -- Storage object paths in private buckets; served to clients as signed URLs.
  proof_of_payment_url   text,
  receipt_url            text,

  customer_notes         text check (char_length(customer_notes) <= 300),
  rejection_reason       text,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  delivered_at           timestamptz
);
create index orders_user_idx   on public.orders (user_id, created_at desc);
create index orders_driver_idx on public.orders (driver_id) where order_status in ('accepted_shopping', 'out_for_delivery');
create index orders_queue_idx  on public.orders (payment_status, created_at) where payment_status = 'pending_verification';
create trigger orders_updated_at before update on public.orders
  for each row execute function public.set_updated_at();

create table public.order_items (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references public.orders(id) on delete cascade,
  product_id  uuid not null references public.products(id),
  sku         text not null,           -- snapshot at time of order
  name        text not null,           -- snapshot at time of order
  unit_price  numeric(10,2) not null check (unit_price >= 0),
  quantity    int not null check (quantity between 1 and 50),
  line_total  numeric(10,2) generated always as (unit_price * quantity) stored,
  unique (order_id, product_id)
);
create index order_items_order_idx on public.order_items (order_id);

create table public.order_status_history (
  id          bigint generated always as identity primary key,
  order_id    uuid not null references public.orders(id) on delete cascade,
  status      order_status not null,
  changed_by  uuid,
  created_at  timestamptz not null default now()
);
create index order_status_history_order_idx on public.order_status_history (order_id, created_at);

-- ---------------------------------------------------------------------------
-- Order workflow controls
-- ---------------------------------------------------------------------------
-- Enforces the allowed lifecycle and the evidence needed at each step:
--   pending_payment_verification -> accepted_shopping  requires verified payment + driver
--   accepted_shopping            -> out_for_delivery   requires the store receipt photo
--   out_for_delivery             -> delivered
--   any open status              -> cancelled
create or replace function public.enforce_order_transition()
returns trigger language plpgsql as $$
begin
  if new.order_status = old.order_status then
    return new;
  end if;

  if old.order_status in ('delivered', 'cancelled') then
    raise exception 'INVALID_TRANSITION' using detail = format('%s is final', old.order_status);
  end if;

  if new.order_status = 'cancelled' then
    return new;
  end if;

  if not (
       (old.order_status = 'pending_payment_verification' and new.order_status = 'accepted_shopping')
    or (old.order_status = 'accepted_shopping'            and new.order_status = 'out_for_delivery')
    or (old.order_status = 'out_for_delivery'             and new.order_status = 'delivered')
  ) then
    raise exception 'INVALID_TRANSITION' using detail = format('%s -> %s', old.order_status, new.order_status);
  end if;

  if new.order_status = 'accepted_shopping' and (new.payment_status <> 'verified' or new.driver_id is null) then
    raise exception 'INVALID_TRANSITION' using detail = 'payment must be verified and a driver assigned';
  end if;

  if new.order_status = 'out_for_delivery' and new.receipt_url is null then
    raise exception 'INVALID_TRANSITION' using detail = 'store receipt photo required before dispatch';
  end if;

  if new.order_status = 'delivered' then
    new.delivered_at := now();
  end if;

  return new;
end $$;

create trigger orders_enforce_transition before update of order_status on public.orders
  for each row execute function public.enforce_order_transition();

create or replace function public.log_order_status()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.order_status is distinct from old.order_status then
    insert into public.order_status_history (order_id, status, changed_by)
    values (new.id, new.order_status,
            coalesce(nullif(current_setting('app.actor_id', true), '')::uuid, auth.uid()));
  end if;
  return new;
end $$;

create trigger orders_log_status after insert or update of order_status on public.orders
  for each row execute function public.log_order_status();

-- ---------------------------------------------------------------------------
-- Pricing & order creation (server-side only)
-- p_items: [{"product_id": "<uuid>", "quantity": 2}, ...]
-- ---------------------------------------------------------------------------
create or replace function public.quote_order(p_user_id uuid, p_items jsonb)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_zone        text;
  v_fee         numeric(10,2);
  v_requested   int;
  v_lines       jsonb;
  v_found       int;
  v_goods       numeric(10,2);
  v_unavailable jsonb;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'EMPTY_CART';
  end if;

  select u.village_zone into v_zone from users u where u.id = p_user_id;
  if not found then
    raise exception 'PROFILE_NOT_FOUND';
  end if;

  select z.delivery_fee into v_fee from delivery_zones z where z.code = v_zone and z.active;
  if v_fee is null then
    raise exception 'ZONE_NOT_SERVICED' using detail = v_zone;
  end if;

  with req as (
    select (e->>'product_id')::uuid as product_id, sum((e->>'quantity')::int) as quantity
    from jsonb_array_elements(p_items) e
    group by 1
  )
  select
    count(*),
    count(p.id),
    coalesce(sum(p.price * r.quantity), 0),
    coalesce(jsonb_agg(jsonb_build_object(
      'product_id', p.id, 'sku', p.sku, 'name', p.name,
      'unit_price', p.price, 'quantity', r.quantity,
      'line_total', p.price * r.quantity
    ) order by p.name) filter (where p.id is not null), '[]'::jsonb),
    coalesce(jsonb_agg(r.product_id) filter (where p.id is null), '[]'::jsonb)
  into v_requested, v_found, v_goods, v_lines, v_unavailable
  from req r
  left join products p on p.id = r.product_id and p.in_stock;

  if v_found < v_requested then
    raise exception 'ITEM_UNAVAILABLE' using detail = v_unavailable::text;
  end if;

  if exists (select 1 from jsonb_array_elements(v_lines) l where (l->>'quantity')::int not between 1 and 50) then
    raise exception 'INVALID_QUANTITY';
  end if;

  return jsonb_build_object(
    'lines',          v_lines,
    'village_zone',   v_zone,
    'goods_estimate', v_goods,
    'delivery_fee',   v_fee,
    'total_amount',   v_goods + v_fee
  );
end $$;

create or replace function public.create_order(
  p_user_id        uuid,
  p_items          jsonb,
  p_payment_method payment_method,
  p_notes          text default null
)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  v_quote jsonb;
  v_order orders%rowtype;
begin
  v_quote := quote_order(p_user_id, p_items);

  insert into orders (user_id, delivery_address, village_zone, latitude, longitude,
                      goods_estimate, delivery_fee, payment_method, customer_notes)
  select u.id, u.address, u.village_zone, u.latitude, u.longitude,
         (v_quote->>'goods_estimate')::numeric, (v_quote->>'delivery_fee')::numeric,
         p_payment_method, nullif(trim(p_notes), '')
  from users u
  where u.id = p_user_id
  returning * into v_order;

  insert into order_items (order_id, product_id, sku, name, unit_price, quantity)
  select v_order.id, (l->>'product_id')::uuid, l->>'sku', l->>'name',
         (l->>'unit_price')::numeric, (l->>'quantity')::int
  from jsonb_array_elements(v_quote->'lines') l;

  return jsonb_build_object(
    'id',             v_order.id,
    'order_number',   v_order.order_number,
    'reference',      'OSN-' || v_order.order_number,
    'goods_estimate', v_order.goods_estimate,
    'delivery_fee',   v_order.delivery_fee,
    'total_amount',   v_order.total_amount,
    'payment_method', v_order.payment_method,
    'payment_status', v_order.payment_status,
    'order_status',   v_order.order_status,
    'lines',          v_quote->'lines'
  );
end $$;

-- Only the backend (service role) may price or create orders.
revoke execute on function public.quote_order(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.create_order(uuid, jsonb, payment_method, text) from public, anon, authenticated;
grant  execute on function public.quote_order(uuid, jsonb) to service_role;
grant  execute on function public.create_order(uuid, jsonb, payment_method, text) to service_role;

-- ---------------------------------------------------------------------------
-- Phone check helper used by users_insert_own (profile phone must match the
-- OTP-verified phone on the auth account). Supabase stores it without '+'.
-- ---------------------------------------------------------------------------
create or replace function public.auth_phone()
returns table (phone_e164 text) language sql stable security definer set search_path = public, auth as $$
  select '+' || ltrim(u.phone, '+') from auth.users u where u.id = auth.uid();
$$;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.delivery_zones       enable row level security;
alter table public.categories           enable row level security;
alter table public.products             enable row level security;
alter table public.users                enable row level security;
alter table public.drivers              enable row level security;
alter table public.orders               enable row level security;
alter table public.order_items          enable row level security;
alter table public.order_status_history enable row level security;

-- Reference data & catalogue: readable by everyone, writable by admins.
create policy zones_read      on public.delivery_zones for select using (true);
create policy zones_admin     on public.delivery_zones for all using (public.is_admin()) with check (public.is_admin());
create policy categories_read  on public.categories for select using (true);
create policy categories_admin on public.categories for all using (public.is_admin()) with check (public.is_admin());
create policy products_read   on public.products for select using (true);
create policy products_admin  on public.products for all using (public.is_admin()) with check (public.is_admin());

-- Users: own profile only; customers cannot grant themselves a role.
create policy users_select_own on public.users for select using (id = auth.uid() or public.is_admin());
create policy users_insert_own on public.users for insert
  with check (id = auth.uid() and role = 'customer' and phone = (select a.phone_e164 from public.auth_phone() a));
create policy users_update_own on public.users for update using (id = auth.uid()) with check (id = auth.uid());
create policy users_admin      on public.users for all using (public.is_admin()) with check (public.is_admin());
-- Column-level guard: customers may edit only their contact/address fields.
revoke update on public.users from authenticated;
grant  update (name, address, village_zone, latitude, longitude) on public.users to authenticated;

-- Drivers: riders see their own record; admins manage all.
create or replace function public.current_driver_id()
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.drivers where user_id = auth.uid();
$$;

create policy drivers_select_own on public.drivers for select using (user_id = auth.uid() or public.is_admin());
create policy drivers_admin      on public.drivers for all using (public.is_admin()) with check (public.is_admin());

-- Orders: read-only for customers (own) and drivers (assigned). Writes via backend.
revoke insert, update, delete on public.orders, public.order_items, public.order_status_history from anon, authenticated;
create policy orders_select on public.orders for select
  using (user_id = auth.uid() or driver_id = public.current_driver_id() or public.is_admin());

create policy order_items_select on public.order_items for select
  using (exists (select 1 from public.orders o where o.id = order_id
                 and (o.user_id = auth.uid() or o.driver_id = public.current_driver_id() or public.is_admin())));

create policy order_history_select on public.order_status_history for select
  using (exists (select 1 from public.orders o where o.id = order_id
                 and (o.user_id = auth.uid() or o.driver_id = public.current_driver_id() or public.is_admin())));

-- ---------------------------------------------------------------------------
-- Storage buckets
--   payment-proofs     private  {user_id}/{order_id}/{timestamp}.{ext}
--   delivery-receipts  private  {order_id}/{timestamp}.{ext}
--   product-images     public   catalogue thumbnails
-- Uploads go through the backend; customers may read their own proofs.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('payment-proofs',    'payment-proofs',    false, 5242880, array['image/jpeg','image/png','image/webp','application/pdf']),
  ('delivery-receipts', 'delivery-receipts', false, 5242880, array['image/jpeg','image/png','image/webp']),
  ('product-images',    'product-images',    true,  1048576, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy proofs_read_own on storage.objects for select
  using (bucket_id = 'payment-proofs' and (storage.foldername(name))[1] = auth.uid()::text);

-- ---------------------------------------------------------------------------
-- Admin operations (called by the backend with the acting admin's user id)
--
-- Every admin action runs as one transaction that checks the admin's role,
-- validates the order state, applies the change and writes an append-only
-- audit record. Rules enforced here:
--   * an admin cannot verify payment on an order they placed themselves
--   * rejecting a payment or cancelling an order requires a written reason
--   * a rider can be assigned only after payment is verified, and only while
--     the rider is not offline
--   * cancelling an order whose payment was verified flags a refund as due
-- ---------------------------------------------------------------------------
alter table public.orders
  add column payment_verified_by uuid references public.users(id),
  add column payment_verified_at timestamptz,
  add column assigned_by         uuid references public.users(id),
  add column cancelled_reason    text check (char_length(cancelled_reason) <= 300);

create table public.admin_audit_log (
  id          bigint generated always as identity primary key,
  actor_id    uuid not null references public.users(id),
  action      text not null,
  entity      text not null,
  entity_id   text not null,
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index admin_audit_log_entity_idx on public.admin_audit_log (entity, entity_id, created_at desc);

create or replace function public.prevent_audit_change()
returns trigger language plpgsql as $$
begin
  raise exception 'AUDIT_LOG_IMMUTABLE';
end $$;
create trigger admin_audit_log_immutable before update or delete on public.admin_audit_log
  for each row execute function public.prevent_audit_change();

alter table public.admin_audit_log enable row level security;
create policy audit_admin_read on public.admin_audit_log for select using (public.is_admin());
revoke insert, update, delete on public.admin_audit_log from anon, authenticated;

create or replace function public._admin_begin(p_admin uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from users where id = p_admin and role = 'admin') then
    raise exception 'NOT_ADMIN';
  end if;
  perform set_config('app.actor_id', p_admin::text, true);
end $$;

create or replace function public._audit(p_admin uuid, p_action text, p_entity text, p_entity_id text, p_details jsonb)
returns void language sql security definer set search_path = public as $$
  insert into admin_audit_log (actor_id, action, entity, entity_id, details)
  values (p_admin, p_action, p_entity, p_entity_id, coalesce(p_details, '{}'::jsonb));
$$;

create or replace function public._require_reason(p_reason text)
returns text language plpgsql immutable as $$
begin
  if p_reason is null or char_length(trim(p_reason)) < 3 then
    raise exception 'REASON_REQUIRED';
  end if;
  return left(trim(p_reason), 300);
end $$;

create or replace function public.admin_verify_payment(p_admin uuid, p_order uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders%rowtype;
begin
  perform _admin_begin(p_admin);
  select * into o from orders where id = p_order for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if o.user_id = p_admin then raise exception 'SELF_APPROVAL'; end if;
  if o.order_status = 'cancelled' or o.payment_status <> 'pending_verification' then
    raise exception 'INVALID_PAYMENT_STATE' using detail = o.payment_status::text;
  end if;

  update orders
     set payment_status = 'verified', payment_verified_by = p_admin, payment_verified_at = now(), rejection_reason = null
   where id = p_order
  returning * into o;

  perform _audit(p_admin, 'payment.verified', 'order', p_order::text,
    jsonb_build_object('reference', 'OSN-' || o.order_number, 'total_amount', o.total_amount,
                       'payment_method', o.payment_method, 'payment_reference', o.payment_reference));
  return to_jsonb(o);
end $$;

create or replace function public.admin_reject_payment(p_admin uuid, p_order uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; v_reason text;
begin
  perform _admin_begin(p_admin);
  v_reason := _require_reason(p_reason);
  select * into o from orders where id = p_order for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if o.order_status = 'cancelled' or o.payment_status <> 'pending_verification' then
    raise exception 'INVALID_PAYMENT_STATE' using detail = o.payment_status::text;
  end if;

  update orders set payment_status = 'rejected', rejection_reason = v_reason
   where id = p_order
  returning * into o;

  perform _audit(p_admin, 'payment.rejected', 'order', p_order::text,
    jsonb_build_object('reference', 'OSN-' || o.order_number, 'reason', v_reason, 'payment_reference', o.payment_reference));
  return to_jsonb(o);
end $$;

create or replace function public.admin_assign_driver(p_admin uuid, p_order uuid, p_driver uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; d drivers%rowtype; v_previous uuid;
begin
  perform _admin_begin(p_admin);
  select * into o from orders where id = p_order for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  select * into d from drivers where id = p_driver;
  if not found then raise exception 'DRIVER_NOT_FOUND'; end if;
  if d.status = 'offline' then raise exception 'DRIVER_OFFLINE'; end if;
  if o.payment_status <> 'verified' then
    raise exception 'INVALID_PAYMENT_STATE' using detail = o.payment_status::text;
  end if;
  if o.order_status not in ('pending_payment_verification', 'accepted_shopping') then
    raise exception 'INVALID_ORDER_STATE' using detail = o.order_status::text;
  end if;

  v_previous := o.driver_id;
  update orders
     set driver_id = p_driver, assigned_by = p_admin, order_status = 'accepted_shopping'
   where id = p_order
  returning * into o;

  perform _audit(p_admin, case when v_previous is null then 'order.driver_assigned' else 'order.driver_reassigned' end,
    'order', p_order::text,
    jsonb_build_object('reference', 'OSN-' || o.order_number, 'driver_id', p_driver, 'driver_name', d.name,
                       'previous_driver_id', v_previous));
  return to_jsonb(o);
end $$;

create or replace function public.admin_cancel_order(p_admin uuid, p_order uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; v_reason text;
begin
  perform _admin_begin(p_admin);
  v_reason := _require_reason(p_reason);
  select * into o from orders where id = p_order for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if o.order_status in ('delivered', 'cancelled') then
    raise exception 'INVALID_ORDER_STATE' using detail = o.order_status::text;
  end if;

  update orders set order_status = 'cancelled', cancelled_reason = v_reason
   where id = p_order
  returning * into o;
  if o.driver_id is not null then perform _refresh_driver_status(o.driver_id); end if;

  perform _audit(p_admin, 'order.cancelled', 'order', p_order::text,
    jsonb_build_object('reference', 'OSN-' || o.order_number, 'reason', v_reason,
                       'refund_due', o.payment_status = 'verified', 'total_amount', o.total_amount));
  return to_jsonb(o) || jsonb_build_object('refund_due', o.payment_status = 'verified');
end $$;

create or replace function public.admin_save_driver(p_admin uuid, p_driver uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d drivers%rowtype; v_before jsonb;
begin
  perform _admin_begin(p_admin);
  if p_driver is null then
    insert into drivers (name, phone, vehicle_type, plate_number, status)
    values (trim(p_data->>'name'), p_data->>'phone',
            coalesce((p_data->>'vehicle_type')::vehicle_type, 'scooter'),
            nullif(trim(p_data->>'plate_number'), ''),
            coalesce((p_data->>'status')::driver_status, 'offline'))
    returning * into d;
    perform _audit(p_admin, 'driver.created', 'driver', d.id::text, to_jsonb(d));
  else
    select to_jsonb(x) into v_before from drivers x where id = p_driver for update;
    if v_before is null then raise exception 'DRIVER_NOT_FOUND'; end if;
    update drivers set
      name         = coalesce(trim(p_data->>'name'), name),
      phone        = coalesce(p_data->>'phone', phone),
      vehicle_type = coalesce((p_data->>'vehicle_type')::vehicle_type, vehicle_type),
      plate_number = case when p_data ? 'plate_number' then nullif(trim(p_data->>'plate_number'), '') else plate_number end,
      status       = coalesce((p_data->>'status')::driver_status, status)
    where id = p_driver
    returning * into d;
    perform _audit(p_admin, 'driver.updated', 'driver', d.id::text,
      jsonb_build_object('before', v_before - 'updated_at', 'after', to_jsonb(d) - 'updated_at'));
  end if;
  return to_jsonb(d);
end $$;

create or replace function public.admin_update_product(p_admin uuid, p_product uuid, p_data jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare p products%rowtype; v_before products%rowtype;
begin
  perform _admin_begin(p_admin);
  select * into v_before from products where id = p_product for update;
  if not found then raise exception 'PRODUCT_NOT_FOUND'; end if;
  if p_data ? 'category' and not exists (select 1 from categories where slug = p_data->>'category') then
    raise exception 'CATEGORY_NOT_FOUND' using detail = p_data->>'category';
  end if;

  update products set
    name     = coalesce(trim(p_data->>'name'), name),
    category = coalesce(p_data->>'category', category),
    price    = coalesce(round((p_data->>'price')::numeric, 2), price),
    in_stock = coalesce((p_data->>'in_stock')::boolean, in_stock)
  where id = p_product
  returning * into p;

  perform _audit(p_admin, 'product.updated', 'product', p.id::text,
    jsonb_build_object('sku', p.sku,
                       'price_before', v_before.price, 'price_after', p.price,
                       'in_stock_before', v_before.in_stock, 'in_stock_after', p.in_stock));
  return to_jsonb(p);
end $$;

-- Bulk price-list import, all-or-nothing: if any row is invalid nothing is
-- changed and the list of row errors is returned.
-- p_rows: [{"sku","name","category" (slug or name),"price","in_stock","image_url"}]
create or replace function public.admin_import_products(p_admin uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_errors jsonb;
  v_inserted int;
  v_updated int;
  v_price_changes int;
begin
  perform _admin_begin(p_admin);
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'EMPTY_IMPORT';
  end if;

  drop table if exists _import;
  create temp table _import on commit drop as
  select e.ord::int as row_no,
         nullif(trim(x.sku), '') as sku,
         nullif(trim(x.name), '') as name,
         x.category,
         c.slug as category_slug,
         x.price,
         coalesce(x.in_stock, true) as in_stock,
         nullif(trim(x.image_url), '') as image_url
  from jsonb_array_elements(p_rows) with ordinality as e(val, ord)
  cross join lateral jsonb_to_record(e.val) as x(sku text, name text, category text, price numeric, in_stock boolean, image_url text)
  left join categories c on c.slug = lower(trim(x.category)) or lower(c.name) = lower(trim(x.category));

  select jsonb_agg(jsonb_build_object('row', row_no, 'sku', sku, 'error', err) order by row_no)
  into v_errors
  from (
    select row_no, sku,
      case
        when sku is null then 'SKU is missing'
        when name is null then 'Name is missing'
        when price is null or price < 0 then 'Price is missing or negative'
        when category_slug is null then format('Unknown category "%s"', coalesce(category, ''))
        when count(*) over (partition by sku) > 1 then 'SKU appears more than once in the file'
      end as err
    from _import
  ) checks
  where err is not null;

  if v_errors is not null then
    return jsonb_build_object('ok', false, 'errors', v_errors);
  end if;

  select count(*) into v_price_changes
  from _import i join products p on p.sku = i.sku
  where p.price <> round(i.price, 2);

  with upserted as (
    insert into products (sku, name, category, price, in_stock, image_url, last_synced_at)
    select sku, name, category_slug, round(price, 2), in_stock, image_url, now() from _import
    on conflict (sku) do update set
      name = excluded.name,
      category = excluded.category,
      price = excluded.price,
      in_stock = excluded.in_stock,
      image_url = coalesce(excluded.image_url, products.image_url),
      last_synced_at = now()
    returning (xmax = 0) as inserted
  )
  select count(*) filter (where inserted), count(*) filter (where not inserted)
  into v_inserted, v_updated
  from upserted;

  perform _audit(p_admin, 'catalogue.imported', 'catalogue', 'products',
    jsonb_build_object('rows', jsonb_array_length(p_rows), 'inserted', v_inserted,
                       'updated', v_updated, 'price_changes', v_price_changes));

  return jsonb_build_object('ok', true, 'inserted', v_inserted, 'updated', v_updated, 'price_changes', v_price_changes);
end $$;

-- Daily operations report for orders placed on p_date (Namibian time).
create or replace function public.admin_daily_report(p_admin uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v jsonb;
begin
  if not exists (select 1 from users where id = p_admin and role = 'admin') then
    raise exception 'NOT_ADMIN';
  end if;

  with o as (
    select * from orders where (created_at at time zone 'Africa/Windhoek')::date = p_date
  )
  select jsonb_build_object(
    'date', p_date,
    'orders_total', count(*),
    'orders_by_status', coalesce((select jsonb_object_agg(order_status, n) from (select order_status, count(*) as n from o group by 1) s), '{}'::jsonb),
    'expected_payments', coalesce(sum(total_amount) filter (where order_status <> 'cancelled'), 0),
    'verified_payments', coalesce(sum(total_amount) filter (where payment_status = 'verified'), 0),
    'awaiting_verification', coalesce(sum(total_amount) filter (where payment_status = 'pending_verification' and order_status <> 'cancelled'), 0),
    'awaiting_proof', coalesce(sum(total_amount) filter (where payment_status in ('awaiting_proof', 'rejected') and order_status <> 'cancelled'), 0),
    'delivery_fees_verified', coalesce(sum(delivery_fee) filter (where payment_status = 'verified' and order_status <> 'cancelled'), 0),
    'receipt_variance', coalesce(sum(final_goods_amount - goods_estimate) filter (where final_goods_amount is not null), 0),
    'refunds_due', count(*) filter (where order_status = 'cancelled' and payment_status = 'verified')
  )
  into v
  from o;

  return v;
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    '_admin_begin(uuid)', '_audit(uuid, text, text, text, jsonb)',
    'admin_verify_payment(uuid, uuid)', 'admin_reject_payment(uuid, uuid, text)',
    'admin_assign_driver(uuid, uuid, uuid)', 'admin_cancel_order(uuid, uuid, text)',
    'admin_save_driver(uuid, uuid, jsonb)', 'admin_update_product(uuid, uuid, jsonb)',
    'admin_import_products(uuid, jsonb)', 'admin_daily_report(uuid, date)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Rider operations, delivery confirmation and push notifications
--
--   * A rider signs in to the mobile app with the phone number an admin
--     registered; rider_claim() links that login to the rider record once.
--   * Dispatch requires the till-receipt photo and the receipt total. It
--     creates a 4-digit delivery code that only the customer can see.
--   * The rider enters the customer's code to confirm delivery. After 5 wrong
--     codes the order locks and only an admin can close it, with a reason.
-- ---------------------------------------------------------------------------
alter table public.orders add column dispatched_at timestamptz;

create table public.order_delivery_codes (
  order_id         uuid primary key references public.orders(id) on delete cascade,
  code             text not null check (code ~ '^[0-9]{4}$'),
  failed_attempts  int not null default 0,
  created_at       timestamptz not null default now()
);
alter table public.order_delivery_codes enable row level security;
-- Only the customer who placed the order can read its code; riders cannot.
create policy delivery_code_owner on public.order_delivery_codes for select
  using (exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid()));
revoke insert, update, delete on public.order_delivery_codes from anon, authenticated;

-- Expo push tokens per signed-in device. Backend access only.
create table public.push_tokens (
  token       text primary key check (char_length(token) <= 200),
  user_id     uuid not null references auth.users(id) on delete cascade,
  platform    text check (platform in ('ios', 'android')),
  updated_at  timestamptz not null default now()
);
create index push_tokens_user_idx on public.push_tokens (user_id);
alter table public.push_tokens enable row level security;
revoke all on public.push_tokens from anon, authenticated;

create or replace function public.rider_claim(p_user uuid)
returns jsonb language plpgsql security definer set search_path = public, auth as $$
declare v_phone text; d drivers%rowtype;
begin
  select * into d from drivers where user_id = p_user;
  if found then return to_jsonb(d); end if;

  select '+' || ltrim(u.phone, '+') into v_phone from auth.users u where u.id = p_user;
  if v_phone is null then raise exception 'NOT_RIDER'; end if;

  select * into d from drivers where phone = v_phone for update;
  if not found then raise exception 'NOT_RIDER'; end if;
  if d.user_id is not null then raise exception 'RIDER_ACCOUNT_CONFLICT'; end if;

  update drivers set user_id = p_user where id = d.id returning * into d;
  return to_jsonb(d);
end $$;

create or replace function public._rider_begin(p_user uuid)
returns drivers language plpgsql security definer set search_path = public as $$
declare d drivers%rowtype;
begin
  select * into d from drivers where user_id = p_user;
  if not found then raise exception 'NOT_RIDER'; end if;
  perform set_config('app.actor_id', p_user::text, true);
  return d;
end $$;

-- Locks an order and confirms it is assigned to this rider. Orders assigned to
-- someone else are reported as not found so their existence is not revealed.
create or replace function public._rider_order(p_driver uuid, p_order uuid)
returns orders language plpgsql security definer set search_path = public as $$
declare o orders%rowtype;
begin
  select * into o from orders where id = p_order for update;
  if not found or o.driver_id is distinct from p_driver then raise exception 'ORDER_NOT_FOUND'; end if;
  return o;
end $$;

-- on_delivery while the rider has an order on the road; otherwise back to available.
create or replace function public._refresh_driver_status(p_driver uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from orders where driver_id = p_driver and order_status = 'out_for_delivery') then
    update drivers set status = 'on_delivery' where id = p_driver and status <> 'on_delivery';
  else
    update drivers set status = 'available' where id = p_driver and status = 'on_delivery';
  end if;
end $$;

create or replace function public.rider_set_status(p_user uuid, p_status driver_status)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d drivers%rowtype;
begin
  d := _rider_begin(p_user);
  if p_status not in ('available', 'offline') then raise exception 'INVALID_RIDER_STATUS'; end if;
  if p_status = 'offline' and exists (select 1 from orders where driver_id = d.id and order_status = 'out_for_delivery') then
    raise exception 'RIDER_HAS_DELIVERIES';
  end if;
  update drivers set status = p_status where id = d.id returning * into d;
  perform _refresh_driver_status(d.id);
  select * into d from drivers where id = d.id;
  return to_jsonb(d);
end $$;

create or replace function public.rider_dispatch(p_user uuid, p_order uuid, p_receipt_path text, p_final_amount numeric)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d drivers%rowtype; o orders%rowtype;
begin
  d := _rider_begin(p_user);
  o := _rider_order(d.id, p_order);
  if o.order_status <> 'accepted_shopping' then
    raise exception 'INVALID_ORDER_STATE' using detail = o.order_status::text;
  end if;
  if p_final_amount is null or p_final_amount < 0 or p_final_amount > 100000 then raise exception 'INVALID_AMOUNT'; end if;
  if p_receipt_path is null or p_receipt_path = '' then raise exception 'RECEIPT_REQUIRED'; end if;

  update orders
     set receipt_url = p_receipt_path, final_goods_amount = round(p_final_amount, 2),
         dispatched_at = now(), order_status = 'out_for_delivery'
   where id = p_order
  returning * into o;

  insert into order_delivery_codes (order_id, code)
  values (o.id, lpad(floor(random() * 10000)::int::text, 4, '0'))
  on conflict (order_id) do update set code = excluded.code, failed_attempts = 0;

  perform _refresh_driver_status(d.id);

  return jsonb_build_object(
    'id', o.id, 'order_number', o.order_number, 'order_status', o.order_status, 'user_id', o.user_id,
    'goods_estimate', o.goods_estimate, 'final_goods_amount', o.final_goods_amount,
    'receipt_variance', o.final_goods_amount - o.goods_estimate);
end $$;

-- Returns {ok:false, attempts_left, locked} for a wrong code instead of raising,
-- so the failed-attempt counter is saved.
create or replace function public.rider_confirm_delivery(p_user uuid, p_order uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare d drivers%rowtype; o orders%rowtype; c order_delivery_codes%rowtype;
begin
  d := _rider_begin(p_user);
  o := _rider_order(d.id, p_order);
  if o.order_status <> 'out_for_delivery' then
    raise exception 'INVALID_ORDER_STATE' using detail = o.order_status::text;
  end if;

  select * into c from order_delivery_codes where order_id = o.id for update;
  if not found then raise exception 'INVALID_ORDER_STATE' using detail = 'no delivery code'; end if;
  if c.failed_attempts >= 5 then
    return jsonb_build_object('ok', false, 'locked', true, 'attempts_left', 0);
  end if;

  if c.code <> trim(coalesce(p_code, '')) then
    update order_delivery_codes set failed_attempts = failed_attempts + 1 where order_id = o.id
    returning * into c;
    return jsonb_build_object('ok', false, 'locked', c.failed_attempts >= 5, 'attempts_left', greatest(0, 5 - c.failed_attempts));
  end if;

  update orders set order_status = 'delivered' where id = o.id returning * into o;
  perform _refresh_driver_status(d.id);
  return jsonb_build_object('ok', true, 'id', o.id, 'order_number', o.order_number,
                            'order_status', o.order_status, 'user_id', o.user_id);
end $$;

-- Admin closes a delivery the code could not confirm (e.g. customer's phone dead, code locked).
create or replace function public.admin_mark_delivered(p_admin uuid, p_order uuid, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; v_reason text; v_attempts int;
begin
  perform _admin_begin(p_admin);
  v_reason := _require_reason(p_reason);
  select * into o from orders where id = p_order for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if o.order_status <> 'out_for_delivery' then
    raise exception 'INVALID_ORDER_STATE' using detail = o.order_status::text;
  end if;
  select failed_attempts into v_attempts from order_delivery_codes where order_id = o.id;

  update orders set order_status = 'delivered' where id = p_order returning * into o;
  if o.driver_id is not null then perform _refresh_driver_status(o.driver_id); end if;

  perform _audit(p_admin, 'order.delivered_override', 'order', p_order::text,
    jsonb_build_object('reference', 'OSN-' || o.order_number, 'reason', v_reason, 'failed_code_attempts', coalesce(v_attempts, 0)));
  return to_jsonb(o);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'rider_claim(uuid)', '_rider_begin(uuid)', '_rider_order(uuid, uuid)', '_refresh_driver_status(uuid)',
    'rider_set_status(uuid, driver_status)', 'rider_dispatch(uuid, uuid, text, numeric)',
    'rider_confirm_delivery(uuid, uuid, text)', 'admin_mark_delivered(uuid, uuid, text)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- Live order tracking in the customer app (Supabase Realtime respects RLS).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.orders;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Photo retention (privacy notice: photos deleted 12 months after the order)
--
-- The backend job (backend/src/jobs/purgePhotos.js) runs daily:
--   1. photos_due_for_deletion() lists payment screenshots and till-slip photos
--      older than the cut-off, including old screenshots replaced by a
--      resubmission; photos of orders that are still open are never listed.
--   2. The job deletes the files through the Storage API.
--   3. mark_photos_purged() clears the order links and logs the run.
-- Order amounts, references and history are kept; only the images go.
-- ---------------------------------------------------------------------------
alter table public.orders add column photos_purged_at timestamptz;

create table public.retention_log (
  id               bigint generated always as identity primary key,
  run_at           timestamptz not null default now(),
  cutoff           timestamptz not null,
  bucket           text not null,
  objects_deleted  int not null check (objects_deleted >= 0)
);
alter table public.retention_log enable row level security;
create policy retention_log_admin_read on public.retention_log for select using (public.is_admin());
revoke insert, update, delete on public.retention_log from anon, authenticated;

create or replace function public.photos_due_for_deletion(p_cutoff timestamptz, p_limit int default 100)
returns table (bucket_id text, name text)
language sql stable security definer set search_path = public, storage as $$
  select o.bucket_id, o.name
  from storage.objects o
  where o.bucket_id in ('payment-proofs', 'delivery-receipts')
    and o.created_at < p_cutoff
    and not exists (
      select 1 from public.orders ord
      where ord.order_status in ('pending_payment_verification', 'accepted_shopping', 'out_for_delivery')
        and (ord.proof_of_payment_url = o.name or ord.receipt_url = o.name)
    )
  order by o.created_at
  limit least(greatest(p_limit, 1), 1000);
$$;

-- Called after the files are deleted. p_deleted: [{"bucket_id": "...", "name": "..."}]
create or replace function public.mark_photos_purged(p_cutoff timestamptz, p_deleted jsonb)
returns int language plpgsql security definer set search_path = public as $$
declare v_orders int;
begin
  -- One UPDATE: two updates of the same row in one statement would drop one of them.
  with d as (
    select e->>'bucket_id' as bucket_id, e->>'name' as name from jsonb_array_elements(p_deleted) e
  ), cleared as (
    update orders o set
      proof_of_payment_url = case when exists (select 1 from d where d.bucket_id = 'payment-proofs' and d.name = o.proof_of_payment_url)
                                  then null else o.proof_of_payment_url end,
      receipt_url          = case when exists (select 1 from d where d.bucket_id = 'delivery-receipts' and d.name = o.receipt_url)
                                  then null else o.receipt_url end,
      photos_purged_at     = now()
    where exists (select 1 from d
                  where (d.bucket_id = 'payment-proofs' and d.name = o.proof_of_payment_url)
                     or (d.bucket_id = 'delivery-receipts' and d.name = o.receipt_url))
    returning o.id
  )
  select count(*) into v_orders from cleared;

  insert into retention_log (cutoff, bucket, objects_deleted)
  select p_cutoff, b, count(*) filter (where e->>'bucket_id' = b)
  from unnest(array['payment-proofs', 'delivery-receipts']) b
  cross join jsonb_array_elements(p_deleted) e
  group by b
  having count(*) filter (where e->>'bucket_id' = b) > 0;

  return v_orders;
end $$;

revoke execute on function public.photos_due_for_deletion(timestamptz, int) from public, anon, authenticated;
revoke execute on function public.mark_photos_purged(timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.photos_due_for_deletion(timestamptz, int) to service_role;
grant execute on function public.mark_photos_purged(timestamptz, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Account deletion (privacy notice: "Delete your account")
--
-- A customer deletes their own account from the app. DELETE /api/me runs:
--   1. account_deletion_photos() refuses admins, riders and customers with an
--      open order, and lists the customer's payment screenshots and till-slip photos.
--   2. The backend deletes those files through the Storage API.
--   3. anonymise_customer_orders() strips the address, map pin, notes, payment
--      reference and photo links from the customer's orders and logs the deletion.
--   4. The backend deletes the auth user; the profile and push tokens go with it,
--      and the orders are unlinked (user_id set to null).
-- Order amounts, items and status history are kept as financial records.
--
-- The same steps run daily for inactive customers (privacy notice: account
-- details are kept 12 months after the last order): inactive_customer_accounts()
-- lists customers with no order, and no new account, since the cut-off.
--
-- An admin can also delete a customer's account on request (e.g. the customer
-- can no longer open the app): admin_begin_customer_deletion() checks and
-- audits the request, then the backend runs the same steps.
--
-- This section can be run again on a project that already has an earlier
-- version of it (see the Step 2 setup guide).
-- ---------------------------------------------------------------------------
alter table public.orders alter column user_id drop not null;
alter table public.orders drop constraint if exists orders_user_id_fkey,
  add constraint orders_user_id_fkey foreign key (user_id) references public.users(id) on delete set null;
alter table public.orders add column if not exists customer_deleted_at timestamptz;

-- No personal data: only when, why, and how much was removed.
create table if not exists public.account_deletion_log (
  id                bigint generated always as identity primary key,
  deleted_at        timestamptz not null default now(),
  orders_anonymised int not null check (orders_anonymised >= 0),
  photos_deleted    int not null check (photos_deleted >= 0)
);
alter table public.account_deletion_log add column if not exists reason text not null default 'customer_request';
alter table public.account_deletion_log drop constraint if exists account_deletion_log_reason_check,
  add constraint account_deletion_log_reason_check check (reason in ('customer_request', 'admin_request', 'inactive'));
alter table public.account_deletion_log enable row level security;
drop policy if exists account_deletion_log_admin_read on public.account_deletion_log;
create policy account_deletion_log_admin_read on public.account_deletion_log for select using (public.is_admin());
revoke insert, update, delete on public.account_deletion_log from anon, authenticated;

create or replace function public._account_deletion_check(p_user uuid)
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if exists (select 1 from users where id = p_user and role = 'admin') then raise exception 'ADMIN_ACCOUNT'; end if;
  if exists (select 1 from drivers where user_id = p_user) then raise exception 'RIDER_ACCOUNT'; end if;
  if exists (select 1 from orders where user_id = p_user
             and order_status in ('pending_payment_verification', 'accepted_shopping', 'out_for_delivery')) then
    raise exception 'OPEN_ORDERS';
  end if;
end $$;

create or replace function public.account_deletion_photos(p_user uuid)
returns table (bucket_id text, name text)
language plpgsql stable security definer set search_path = public, storage as $$
begin
  perform public._account_deletion_check(p_user);
  return query
    select o.bucket_id, o.name
    from storage.objects o
    where (o.bucket_id = 'payment-proofs' and o.name like p_user::text || '/%')
       or (o.bucket_id = 'delivery-receipts' and exists (
             select 1 from public.orders ord where ord.user_id = p_user and o.name like ord.id::text || '/%'))
    order by o.bucket_id, o.name;
end $$;

-- Called after the photos are deleted. Returns the number of orders anonymised.
drop function if exists public.anonymise_customer_orders(uuid, int);
create or replace function public.anonymise_customer_orders(p_user uuid, p_photos_deleted int, p_reason text default 'customer_request')
returns int language plpgsql security definer set search_path = public as $$
declare v_orders int;
begin
  perform _account_deletion_check(p_user);

  update orders set
    delivery_address     = 'Deleted account',
    latitude             = null,
    longitude            = null,
    customer_notes       = null,
    payment_reference    = null,
    proof_of_payment_url = null,
    receipt_url          = null,
    photos_purged_at     = coalesce(photos_purged_at, now()),
    customer_deleted_at  = now()
  where user_id = p_user;
  get diagnostics v_orders = row_count;

  update order_status_history set changed_by = null where changed_by = p_user;
  delete from order_delivery_codes c using orders o where c.order_id = o.id and o.user_id = p_user;

  insert into account_deletion_log (reason, orders_anonymised, photos_deleted) values (p_reason, v_orders, greatest(p_photos_deleted, 0));
  return v_orders;
end $$;

-- Admin deletes a customer's account on the customer's request. Checks the same
-- rules as the app and records who asked and why; the backend then deletes.
create or replace function public.admin_begin_customer_deletion(p_admin uuid, p_user uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare v_reason text;
begin
  perform _admin_begin(p_admin);
  v_reason := _require_reason(p_reason);
  if not exists (select 1 from users where id = p_user) then raise exception 'CUSTOMER_NOT_FOUND'; end if;
  perform _account_deletion_check(p_user);
  perform _audit(p_admin, 'customer.deleted', 'customer', p_user::text,
    jsonb_build_object('reason', v_reason, 'orders', (select count(*) from orders where user_id = p_user)));
end $$;

-- Customers whose last order (or, with no orders, whose sign-up) is before the
-- cut-off. Admins, riders and anyone with an open order are never listed.
create or replace function public.inactive_customer_accounts(p_cutoff timestamptz, p_limit int default 100)
returns table (user_id uuid)
language sql stable security definer set search_path = public as $$
  select u.id
  from users u
  where u.role = 'customer'
    and u.created_at < p_cutoff
    and not exists (select 1 from drivers d where d.user_id = u.id)
    and not exists (select 1 from orders o where o.user_id = u.id
                    and (o.created_at >= p_cutoff
                         or o.order_status in ('pending_payment_verification', 'accepted_shopping', 'out_for_delivery')))
  order by u.created_at
  limit least(greatest(p_limit, 1), 1000);
$$;

revoke execute on function public._account_deletion_check(uuid) from public, anon, authenticated;
revoke execute on function public.account_deletion_photos(uuid) from public, anon, authenticated;
revoke execute on function public.anonymise_customer_orders(uuid, int, text) from public, anon, authenticated;
revoke execute on function public.inactive_customer_accounts(timestamptz, int) from public, anon, authenticated;
revoke execute on function public.admin_begin_customer_deletion(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.account_deletion_photos(uuid) to service_role;
grant execute on function public.anonymise_customer_orders(uuid, int, text) to service_role;
grant execute on function public.inactive_customer_accounts(timestamptz, int) to service_role;
grant execute on function public.admin_begin_customer_deletion(uuid, uuid, text) to service_role;

-- ---------------------------------------------------------------------------
-- Seed data (adjust fees to the agreed tariff)
-- ---------------------------------------------------------------------------
insert into public.delivery_zones (code, name, delivery_fee, sort_order) values
  ('central', 'Osona Central (near Woermann Brock)', 15.00, 1),
  ('north',   'Osona North',                         20.00, 2),
  ('south',   'Osona South',                         20.00, 3),
  ('outer',   'Outer Plots / Extensions',            30.00, 4);

insert into public.categories (slug, name, sort_order) values
  ('fresh-produce', 'Fresh Produce', 1),
  ('bakery',        'Bakery',        2),
  ('beverages',     'Beverages',     3),
  ('groceries',     'Groceries',     4),
  ('household',     'Household',     5),
  ('personal-care', 'Personal Care', 6);
