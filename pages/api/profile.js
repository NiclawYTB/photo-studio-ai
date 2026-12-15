const logger = require('../../lib/logger');
const { withApiHandler } = require('../../lib/apiHandler');
import { supabaseAdmin } from '../../lib/supabase';
import { enforceRateLimit, methodNotAllowed, requireUser } from '../../lib/apiSecurity';

async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);

  const user = await requireUser(req, res);
  if (!user) return;

  if (!(await enforceRateLimit(res, user, 'profile', 10, 60))) return;

  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Service temporairement indisponible' });
  }

  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: 'Corps de requête invalide' });
  }

  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'full_name') {
    return res.status(400).json({ error: 'Propriétés de profil non autorisées' });
  }

  if (typeof body.full_name !== 'string' || body.full_name.length > 120) {
    return res.status(400).json({ error: 'Nom invalide' });
  }

  const fullName = body.full_name.trim();
  if (!fullName || fullName.length > 60 || /[\u0000-\u001F\u007F]/.test(fullName)) {
    return res.status(400).json({ error: 'Le nom doit contenir entre 1 et 60 caractères' });
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('profiles')
      .update({ full_name: fullName })
      .eq('id', user.id)
      .select('id')
      .maybeSingle();

    if (error) {
      logger.error('[api/profile] Profile update failed:', error.code || 'unknown database error');
      return res.status(500).json({ error: 'Impossible de mettre à jour le profil' });
    }
    if (!data) return res.status(404).json({ error: 'Profil introuvable' });

    return res.status(200).json({ ok: true, full_name: fullName });
  } catch (error) {
    logger.error('[api/profile] Unexpected error:', error?.name || 'unknown error');
    return res.status(500).json({ error: 'Erreur interne' });
  }
}

export default withApiHandler(handler, { route: '/api/profile' });
