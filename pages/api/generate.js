const logger = require('../../lib/logger');
const { withApiHandler } = require('../../lib/apiHandler');
import Replicate from 'replicate';
import { supabaseAdmin } from '../../lib/supabase';
import { enforceRateLimit, methodNotAllowed, requireUser } from '../../lib/apiSecurity';
import { buildPrompt } from '../../lib/promptOptions';
import apiValidation from '../../lib/apiValidation.cjs';

const replicate = process.env.REPLICATE_API_TOKEN
  ? new Replicate({ auth: process.env.REPLICATE_API_TOKEN })
  : null;

export const config = {
  api: { bodyParser: { sizeLimit: '15mb' } },
};

async function refundCredit(userId, context) {
  try {
    const { error } = await supabaseAdmin.rpc('add_credits', { uid: userId, amount: 1 });
    if (error) {
      logger.error(`[api/generate] Credit refund failed (${context}):`, error.code || 'unknown database error');
      return false;
    }
    return true;
  } catch (error) {
    logger.error(`[api/generate] Credit refund exception (${context}):`, error?.name || 'unknown error');
    return false;
  }
}

async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);

  const user = await requireUser(req, res);
  if (!user) return;

  if (!(await enforceRateLimit(res, user, 'generate', 10, 600))) return;

  if (!supabaseAdmin || !replicate) {
    return res.status(503).json({ error: 'Service temporairement indisponible' });
  }

  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: 'Corps de requête invalide' });
  }
  if (Object.keys(body).some((key) => !['image', 'selections'].includes(key))) {
    return res.status(400).json({ error: 'Propriétés de requête non autorisées' });
  }

  const image = apiValidation.validateJpegDataUrl(body.image) ? body.image : null;
  const selections = apiValidation.validateSelections(body.selections);
  if (!image) return res.status(400).json({ error: 'Image JPEG invalide ou trop volumineuse' });
  if (!selections) return res.status(400).json({ error: 'Sélections invalides' });

  let newCredits;
  try {
    const { data, error } = await supabaseAdmin.rpc('decrement_credit', { uid: user.id });
    if (error) {
      logger.error('[api/generate] Credit debit failed:', error.code || 'unknown database error');
      return res.status(500).json({ error: 'Impossible de vérifier les crédits' });
    }
    if (data === null || data === undefined || data < 0) {
      return res.status(402).json({ error: 'Crédits insuffisants', credits: 0 });
    }
    newCredits = data;
  } catch (error) {
    logger.error('[api/generate] Credit debit exception:', error?.name || 'unknown error');
    return res.status(500).json({ error: 'Impossible de vérifier les crédits' });
  }

  let prediction;
  try {
    prediction = await replicate.predictions.create({
      model: 'black-forest-labs/flux-kontext-pro',
      input: {
        prompt: buildPrompt(selections),
        input_image: image,
        output_format: 'jpg',
        output_quality: 90,
      },
    });
  } catch (error) {
    logger.error('[api/generate] Replicate create failed:', error?.name || 'unknown error');
    const refunded = await refundCredit(user.id, 'Replicate failure');
    if (!refunded) {
      return res.status(500).json({ error: 'Génération impossible. Contacte le support pour vérifier ton solde.' });
    }
    return res.status(502).json({ error: 'Le service de génération est temporairement indisponible' });
  }

  const { error: insertError } = await supabaseAdmin
    .from('generations')
    .insert({
      user_id: user.id,
      prediction_id: prediction.id,
      selections,
    });

  if (insertError) {
    logger.error('[api/generate] Generation persistence failed:', insertError.message);
    try {
      await replicate.predictions.cancel(prediction.id);
    } catch (cancelError) {
      logger.error('[api/generate] Prediction cancellation failed:', cancelError?.name || 'unknown error');
    }
    const refunded = await refundCredit(user.id, 'generation persistence failure');
    if (!refunded) {
      return res.status(500).json({ error: 'Génération non enregistrée. Contacte le support pour vérifier ton solde.' });
    }
    return res.status(500).json({ error: 'Impossible d’enregistrer la génération. Ton crédit a été restitué.' });
  }

  return res.status(200).json({
    prediction: { id: prediction.id, status: prediction.status },
    credits: newCredits,
  });
}

export default withApiHandler(handler, { route: '/api/generate' });
