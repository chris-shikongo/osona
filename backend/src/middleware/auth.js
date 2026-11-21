const supabase = require('../lib/supabase');
const { HttpError } = require('../lib/errors');

// Verifies the Supabase access token sent by the mobile app and attaches the user.
async function requireAuth(req, _res, next) {
  try {
    const header = req.get('authorization') || '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      throw new HttpError(401, 'UNAUTHENTICATED', 'Please sign in again.');
    }

    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) {
      throw new HttpError(401, 'UNAUTHENTICATED', 'Your session has expired. Please sign in again.');
    }

    req.user = { id: data.user.id, phone: data.user.phone };
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = { requireAuth };
