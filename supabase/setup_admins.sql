-- =============================================================================
-- Promote the two Osona Delivery admins.
--
-- Run in the Supabase SQL Editor AFTER both people have registered in the
-- mobile app (SMS code + delivery details) with these phone numbers.
-- Two admins are required: an admin cannot verify payment on their own order.
-- =============================================================================

update public.users
   set role = 'admin'
 where phone in ('+264852303030', '+264814303030');

-- Check: both rows should show role = admin. If one is missing, that person
-- has not finished registering in the app yet; run this script again later.
select name, phone, role
  from public.users
 where phone in ('+264852303030', '+264814303030');
