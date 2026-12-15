const logger = require('../../lib/logger');
const { withApiHandler } = require('../../lib/apiHandler');
import Replicate from 'replicate';
import { supabaseAdmin } from '../../lib/supabase';
import { methodNotAllowed, requireUser } from '../../lib/apiSecurity';

const MAX_IDS = 10;
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

const replicate = process.env.REPLICATE_API_TOKEN
  ? new Replicate({ auth: process.env.REPLICATE_API_TOKEN })
  : null;

async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);

  const user = await requireUser(req, res);
  if (!user) return;

  if (!supabaseAdmin || !replicate) {
    return res.status(503).json({ error: 'Service temporairement indisponible' });
  }

  const rawIds = req.query.ids;
  if (typeof rawIds !== 'string' || rawIds.length > 1300) {
    return res.status(400).json({ error: 'Paramètre ids invalide' });
  }

  const ids = rawIds.split(',');
  if (
    ids.length < 1 ||
    ids.length > MAX_IDS ||
    ids.some((id) => !ID_PATTERN.test(id)) ||
    new Set(ids).size !== ids.length
  ) {
    return res.status(400).json({ error: `Fournir entre 1 et ${MAX_IDS} identifiants valides et uniques` });
  }

  try {
    // Ownership is established in our database before contacting Replicate.
    const { data: owned, error: ownershipError } = await supabaseAdmin
      .from('generations')
      .select('prediction_id')
      .eq('user_id', user.id)
      .in('prediction_id', ids);

    if (ownershipError) {
      logger.error('[api/status] Ownership lookup failed:', ownershipError.message);
      return res.status(500).json({ error: 'Impossible de vérifier les générations' });
    }

    const ownedIds = new Set((owned || []).map((row) => row.prediction_id));
    // Do not reveal whether an unknown ID exists for another account.
    if (ownedIds.size !== ids.length || ids.some((id) => !ownedIds.has(id))) {
      return res.status(404).json({ error: 'Une ou plusieurs générations sont introuvables' });
    }

    const predictions = await Promise.all(
      ids.map((id) => replicate.predictions.get(id))
    );

    return res.status(200).json({
      predictions: predictions.map((prediction) => ({
        id: prediction.id,
        status: prediction.status,
        output: prediction.output,
        error: prediction.status === 'failed' ? 'La génération a échoué' : null,
      })),
    });
  } catch (error) {
    logger.error('[api/status] Replicate request failed:', error?.message || 'unknown error');
    return res.status(502).json({ error: 'Impossible de récupérer le statut des générations' });
  }
}


export default withApiHandler(handler, { route: '/api/status.js' });
