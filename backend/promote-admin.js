require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

const TARGET_PHONE = '+264813187856';

async function main() {
  console.log(`Looking for user with phone: ${TARGET_PHONE}...`);

  // 1. Find user in auth.users
  const { data: { users }, error: listErr } = await supabase.auth.admin.listUsers();
  if (listErr) {
    console.error('Error listing auth users:', listErr.message);
    return;
  }

  const cleanPhone = TARGET_PHONE.replace(/\D/g, '');
  let authUser = users.find((u) => {
    const p = (u.phone || '').replace(/\D/g, '');
    return p === cleanPhone || p === `264${cleanPhone.replace(/^264/, '')}`;
  });

  if (!authUser) {
    console.log('User not found in Auth. Creating user now...');
    const { data: newUser, error: createErr } = await supabase.auth.admin.createUser({
      phone: TARGET_PHONE,
      phone_confirm: true,
    });
    if (createErr) {
      console.error('Failed to create auth user:', createErr.message);
      return;
    }
    authUser = newUser.user;
    console.log('Created auth user with ID:', authUser.id);
  } else {
    console.log('Found auth user with ID:', authUser.id, 'phone:', authUser.phone);
  }

  // 2. Ensure row in public.users has role = 'admin'
  const { data: existingProfile } = await supabase
    .from('users')
    .select('id, role')
    .eq('id', authUser.id)
    .maybeSingle();

  if (existingProfile) {
    const { error: updErr } = await supabase
      .from('users')
      .update({ role: 'admin', phone: TARGET_PHONE })
      .eq('id', authUser.id);
    if (updErr) {
      console.error('Failed to update public.users:', updErr.message);
      return;
    }
    console.log('Updated existing profile to admin!');
  } else {
    const { error: insErr } = await supabase
      .from('users')
      .insert({
        id: authUser.id,
        phone: TARGET_PHONE,
        name: 'Admin',
        address: 'Osona Village',
        village_zone: 'central',
        role: 'admin',
      });
    if (insErr) {
      console.error('Failed to insert into public.users:', insErr.message);
      return;
    }
    console.log('Created new admin profile in public.users!');
  }

  console.log(`SUCCESS: ${TARGET_PHONE} is now officially registered as an admin.`);
}

main();
