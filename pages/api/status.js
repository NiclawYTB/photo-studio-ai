const logger = require('../../lib/logger');
const { withApiHandler } = require('../../lib/apiHandler');
import Replicate from 'replicate';
import { supabaseAdmin } from '../../lib/supabase';
import { enforceRateLimit, methodNotAllowed, requireUser } from '../../lib/apiSecurity';
import apiValidation from '../../lib/apiValidation.cjs';

const replicate = process.env.REPLICATE_API_TOKEN
  ? new Replicate({ auth: process.env.REPLICATE_API_TOKEN })
  : null;

async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);

  const user = await requireUser(req, res);
  if (!user) return;

  if (!(await enforceRateLimit(res, user, 'status', 60, 60))) return;

  if (!supabaseAdmin || !replicate) {
    return res.status(503).json({ error: 'Service temporairement indisponible' });
  }

  const parsedIds = apiValidation.parsePredictionIds(req.query.ids);
  if (parsedIds.error) {
    return res.status(400).json({ error: parsedIds.error });
  }
  const { ids } = parsedIds;

  try {
    // Ownership is established in our database before contacting Replicate.
    const { data: owned, error: ownershipError } = await supabaseAdmin
      .from('generations')
      .select('prediction_id, user_id')
      .eq('user_id', user.id)
      .in('prediction_id', ids);

    if (ownershipError) {
      logger.error('[api/status] Ownership lookup failed:', ownershipError.code || 'unknown database error');
      return res.status(500).json({ error: 'Impossible de vérifier les générations' });
    }

    // Verify ownership again in application code, not only in the query filter.
    // Do not reveal whether an unknown ID exists for another account.
    if (!apiValidation.arePredictionIdsOwnedByUser(owned || [], ids, user.id)) {
      return res.status(404).json({ error: 'Une ou plusieurs générations sont introuvables' });
    }

    const predictions = await Promise.all(
      ids.map(async (id) => {
        const prediction = await replicate.predictions.get(id);
        if (!apiValidation.matchesPredictionId(id, prediction)) {
          throw new Error('Replicate returned an unexpected prediction identifier');
        }
        return prediction;
      })
    );

    return res.status(200).json({
      predictions: predictions.map((prediction) => ({
        id: prediction.id,
        status: ['starting', 'processing', 'succeeded', 'failed', 'canceled'].includes(prediction.status)
          ? prediction.status
          : 'unknown',
        output: apiValidation.sanitizeReplicateOutput(prediction.output),
        error: prediction.status === 'failed' ? 'La génération a échoué' : null,
      })),
    });
  } catch (error) {
    logger.error('[api/status] Replicate request failed:', error?.name || 'unknown error');
    return res.status(502).json({ error: 'Impossible de récupérer le statut des générations' });
  }
}

export default withApiHandler(handler, { route: '/api/status' });
