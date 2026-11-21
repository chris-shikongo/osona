const supabase = require('../lib/supabase');
const { HttpError } = require('../lib/errors');

// Runs after requireAuth. Admin rights come from public.users.role only.
async function requireAdmin(req, _res, next) {
  try {
    const { data, error } = await supabase
      .from('users')
      .select('id, name, role')
      .eq('id', req.user.id)
      .maybeSingle();
    if (error) throw error;
    if (!data || data.role !== 'admin') {
      throw new HttpError(403, 'NOT_ADMIN', 'Admin access required.');
    }
    req.admin = { id: data.id, name: data.name };
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { requireAdmin };
