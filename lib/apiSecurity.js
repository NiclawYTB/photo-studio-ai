import { supabaseAdmin } from './supabase';
import apiValidation from './apiValidation.cjs';

/**
 * Authenticate an API request with a Supabase access token.
 * The user identity always comes from Supabase's verified JWT lookup;
 * request-body/query user IDs are never used as identity.
 */
export async function requireUser(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  const authorization = req.headers.authorization || '';
  const match = authorization.match(/^Bearer ([^\s]+)$/i);

  if (!match || match[1].length > 8192) {
    res.status(401).json({ error: 'Authentification requise', code: 'UNAUTHENTICATED' });
    return null;
  }

  if (!supabaseAdmin) {
    console.error('[api-auth] Supabase admin client is not configured');
    res.status(503).json({ error: 'Service temporairement indisponible' });
    return null;
  }

  try {
    const { data, error } = await supabaseAdmin.auth.getUser(token);
    if (!apiValidation.isVerifiedSupabaseUser(data, error)) {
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

/**
 * Distributed fixed-window rate limit backed by PostgreSQL.
 * Fails closed if the migration/RPC is unavailable; never silently falls back
 * to per-instance memory in a serverless deployment.
 */
export async function enforceRateLimit(res, user, action, limit, windowSeconds) {
  if (!supabaseAdmin) {
    res.status(503).json({ error: 'Service temporairement indisponible' });
    return false;
  }

  try {
    const { data: allowed, error } = await supabaseAdmin.rpc('consume_api_rate_limit', {
      p_subject: user.id,
      p_action: action,
      p_limit: limit,
      p_window_seconds: windowSeconds,
    });

    if (error || typeof allowed !== 'boolean') {
      console.error('[api-rate-limit] Rate limit RPC failed:', error?.message || 'invalid response');
      res.status(503).json({ error: 'Protection anti-abus temporairement indisponible' });
      return false;
    }

    if (!apiValidation.isAllowedRateLimitResult(allowed, null)) {
      res.setHeader('Retry-After', String(windowSeconds));
      res.setHeader('Cache-Control', 'no-store');
      res.status(429).json({ error: 'Trop de requêtes. Réessaie plus tard.', code: 'RATE_LIMITED' });
      return false;
    }

    return true;
  } catch (error) {
    console.error('[api-rate-limit] Unexpected rate limit error:', error?.message || 'unknown error');
    res.status(503).json({ error: 'Protection anti-abus temporairement indisponible' });
    return false;
  }
}
