const logger = require('../../../lib/logger');
const { withApiHandler } = require('../../../lib/apiHandler');
import { supabaseAdmin } from '../../../lib/supabase';
import { methodNotAllowed, requireUser } from '../../../lib/apiSecurity';

const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const ALLOWED_IMAGE_HOSTS = new Set(['replicate.delivery']);

async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);

  const user = await requireUser(req, res);
  if (!user) return;

  if (!supabaseAdmin) {
    return res.status(503).json({ error: 'Service temporairement indisponible' });
  }

  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: 'Corps de requête invalide' });
  }

  const { prediction_id, image_url } = body;
  if (
    typeof prediction_id !== 'string' ||
    !ID_PATTERN.test(prediction_id) ||
    typeof image_url !== 'string' ||
    image_url.length > 2048
  ) {
    return res.status(400).json({ error: 'Données de génération invalides' });
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(image_url);
  } catch {
    return res.status(400).json({ error: 'URL image invalide' });
  }

  if (
    parsedUrl.protocol !== 'https:' ||
    !ALLOWED_IMAGE_HOSTS.has(parsedUrl.hostname) ||
    parsedUrl.username ||
    parsedUrl.password
  ) {
    return res.status(400).json({ error: 'Hôte image non autorisé' });
  }

  try {
    const { data, error } = await supabaseAdmin
      .from('generations')
      .update({ image_url: parsedUrl.toString() })
      .eq('prediction_id', prediction_id)
      .eq('user_id', user.id)
      .select('id')
      .maybeSingle();

    if (error) {
      logger.error('[api/generations/update] Database update failed:', error.message);
      return res.status(500).json({ error: 'Impossible de mettre à jour la génération' });
    }
    if (!data) {
      return res.status(404).json({ error: 'Génération introuvable' });
    }

    return res.status(200).json({ ok: true });
  } catch (error) {
    logger.error('[api/generations/update] Unexpected error:', error?.message || 'unknown error');
    return res.status(500).json({ error: 'Erreur interne' });
  }
}


export default withApiHandler(handler, { route: '/api/generations/update.js' });
