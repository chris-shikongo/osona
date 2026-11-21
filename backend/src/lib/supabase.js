const { createClient } = require('@supabase/supabase-js');
const config = require('../config');

// Service-role client: bypasses RLS. Use only on the server, and always scope
// queries to the authenticated user explicitly.
const supabase = createClient(config.supabaseUrl, config.supabaseServiceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

module.exports = supabase;
