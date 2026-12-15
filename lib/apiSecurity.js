import { supabaseAdmin } from './supabase';

/**
 * Authenticate an API request with a Supabase access token.
 * The user identity always comes from Supabase's verified JWT lookup;
 * request-body/query user IDs are never used as identity.
 */
export async function requireUser(req, res) {
  const authorization = req.headers.authorization || '';
  const match = authorization.match(/^Bearer ([^\s]+)$/i);

  if (!match) {
    res.status(401).json({ error: 'Authentification requise', code: 'UNAUTHENTICATED' });
    return null;
  }

  if (!supabaseAdmin) {
    console.error('[api-auth] Supabase admin client is not configured');
    res.status(503).json({ error: 'Service temporairement indisponible' });
    return null;
  }

  try {
    const { data, error } = await supabaseAdmin.auth.getUser(match[1]);
    if (error || !data?.user) {
      res.status(401).json({ error: 'Authentification invalide', code: 'INVALID_TOKEN' });
      return null;
    }
    return data.user;
  } catch (error) {
    console.error('[api-auth] User verification failed:', error?.message || 'unknown error');
    res.status(503).json({ error: 'Service temporairement indisponible' });
    return null;
  }
}

export function methodNotAllowed(res, allowed) {
  res.setHeader('Allow', allowed.join(', '));
  return res.status(405).json({ error: 'Méthode non autorisée', code: 'METHOD_NOT_ALLOWED' });
}
