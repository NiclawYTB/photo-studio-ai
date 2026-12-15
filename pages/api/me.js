const logger = require('../../lib/logger');
const { withApiHandler } = require('../../lib/apiHandler');
import { supabaseAdmin } from '../../lib/supabase';
import { enforceRateLimit, methodNotAllowed, requireUser } from '../../lib/apiSecurity';

async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);

  const user = await requireUser(req, res);
  if (!user) return;

  if (!(await enforceRateLimit(res, user, 'me', 60, 60))) return;

  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Service temporairement indisponible' });
  }

  try {
    const { data: profile, error: profileError } = await supabaseAdmin
      .from('profiles')
      .select('id, full_name, credits')
      .eq('id', user.id)
      .maybeSingle();

    if (profileError) {
      logger.error('[api/me] Profile lookup failed:', profileError.code || 'unknown database error');
      return res.status(500).json({ error: 'Impossible de récupérer le profil' });
    }
    if (!profile) {
      return res.status(404).json({ error: 'Profil introuvable' });
    }

    const { data: generations, error: generationsError } = await supabaseAdmin
      .from('generations')
      .select('id, prediction_id, image_url, selections, created_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(24);

    if (generationsError) {
      logger.error('[api/me] Generations lookup failed:', generationsError.code || 'unknown database error');
      return res.status(500).json({ error: 'Impossible de récupérer les générations' });
    }

    return res.status(200).json({ ...profile, generations: generations || [] });
  } catch (error) {
    logger.error('[api/me] Unexpected error:', error?.name || 'unknown error');
    return res.status(500).json({ error: 'Erreur interne' });
  }
}

export default withApiHandler(handler, { route: '/api/me' });
