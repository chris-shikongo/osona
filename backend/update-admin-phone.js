require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false, autoRefreshToken: false } }
);

const USER_ID = 'c0219770-222e-4abf-bf15-f8adba98f8a6';
const PHONE = '+264813187856';

async function updateAdmin() {
  const { data, error } = await supabase.auth.admin.updateUserById(
    USER_ID,
    { phone: PHONE }
  );

  if (error) {
    console.error('Auth update error:', error.message);
    return;
  }

  console.log('Auth phone updated:', data.user.phone);

  const { error: dbError } = await supabase
    .from('users')
    .update({ phone: PHONE, role: 'admin' })
    .eq('id', USER_ID);

  if (dbError) {
    console.error('Database update error:', dbError.message);
    return;
  }

  console.log('Admin profile updated successfully.');
}

updateAdmin();
