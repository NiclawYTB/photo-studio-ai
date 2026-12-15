const logger = require('../../../lib/logger');
const { withApiHandler } = require('../../../lib/apiHandler');
import Replicate from 'replicate';
import { supabaseAdmin } from '../../../lib/supabase';
import { enforceRateLimit, methodNotAllowed, requireUser } from '../../../lib/apiSecurity';
import apiValidation from '../../../lib/apiValidation.cjs';

const replicate = process.env.REPLICATE_API_TOKEN
  ? new Replicate({ auth: process.env.REPLICATE_API_TOKEN })
  : null;

async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);

  const user = await requireUser(req, res);
  if (!user) return;

  if (!(await enforceRateLimit(res, user, 'generation_update', 30, 60))) return;

  if (!supabaseAdmin || !replicate) {
    return res.status(503).json({ error: 'Service temporairement indisponible' });
  }

  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: 'Corps de requête invalide' });
  }

  if (Object.keys(body).some((key) => !['prediction_id', 'image_url'].includes(key))) {
    return res.status(400).json({ error: 'Propriétés de requête non autorisées' });
  }

  const { prediction_id, image_url } = body;
  if (
    typeof prediction_id !== 'string' ||
    !apiValidation.isPredictionId(prediction_id) ||
    typeof image_url !== 'string' ||
    image_url.length > 2048
  ) {
    return res.status(400).json({ error: 'Données de génération invalides' });
  }

  if (!apiValidation.validateReplicateImageUrl(image_url)) {
    return res.status(400).json({ error: 'URL image non autorisée' });
  }

  try {
    const { data: ownedGeneration, error: ownershipError } = await supabaseAdmin
      .from('generations')
      .select('id, user_id, prediction_id')
      .eq('prediction_id', prediction_id)
      .eq('user_id', user.id)
      .maybeSingle();

    if (ownershipError) {
      logger.error('[api/generations/update] Ownership lookup failed:', ownershipError.code || 'unknown database error');
      return res.status(500).json({ error: 'Impossible de vérifier la génération' });
    }
    if (!ownedGeneration || !apiValidation.arePredictionIdsOwnedByUser([ownedGeneration], [prediction_id], user.id)) {
      return res.status(404).json({ error: 'Génération introuvable' });
    }

    const prediction = await replicate.predictions.get(prediction_id);
    if (!apiValidation.matchesPredictionId(prediction_id, prediction)) {
      return res.status(502).json({ error: 'Réponse du service de génération invalide' });
    }
    const outputs = Array.isArray(prediction.output) ? prediction.output : [prediction.output];
    if (!outputs.includes(image_url)) {
      return res.status(400).json({ error: 'Cette image ne correspond pas à la génération' });
    }

    const { data, error } = await supabaseAdmin
      .from('generations')
      .update({ image_url })
      .eq('prediction_id', prediction_id)
      .eq('user_id', user.id)
      .select('id')
      .maybeSingle();

    if (error) {
      logger.error('[api/generations/update] Database update failed:', error.code || 'unknown database error');
      return res.status(500).json({ error: 'Impossible de mettre à jour la génération' });
    }
    if (!data) {
      return res.status(404).json({ error: 'Génération introuvable' });
    }

    return res.status(200).json({ ok: true });
  } catch (error) {
    logger.error('[api/generations/update] Unexpected error:', error?.name || 'unknown error');
    return res.status(500).json({ error: 'Erreur interne' });
  }
}

export default withApiHandler(handler, { route: '/api/generations/update' });
