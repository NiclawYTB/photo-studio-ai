const logger = require('../../lib/logger');
const { withApiHandler } = require('../../lib/apiHandler');
import Replicate from 'replicate';
import { supabaseAdmin } from '../../lib/supabase';
import { methodNotAllowed, requireUser } from '../../lib/apiSecurity';
import { buildPrompt } from '../../lib/promptOptions';

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const SELECTION_KEYS = new Set(['category', 'productType', 'background', 'support', 'lighting']);

const replicate = process.env.REPLICATE_API_TOKEN
  ? new Replicate({ auth: process.env.REPLICATE_API_TOKEN })
  : null;

export const config = {
  api: { bodyParser: { sizeLimit: '15mb' } },
};

function validateImageDataUrl(value) {
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 128) {
    return null;
  }

  const match = value.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) return null;

  const bytes = Buffer.from(match[1], 'base64');
  if (
    bytes.length < 4 ||
    bytes.length > MAX_IMAGE_BYTES ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8 ||
    bytes[2] !== 0xff ||
    bytes[bytes.length - 2] !== 0xff ||
    bytes[bytes.length - 1] !== 0xd9
  ) {
    return null;
  }

  return value;
}

function validateSelections(value) {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (Object.keys(value).some((key) => !SELECTION_KEYS.has(key))) return null;

  for (const [key, entry] of Object.entries(value)) {
    if (entry !== null && (typeof entry !== 'string' || entry.length > 64)) return null;
  }
  return value;
}

async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);

  const user = await requireUser(req, res);
  if (!user) return;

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

  const image = validateImageDataUrl(body.image);
  const selections = validateSelections(body.selections);
  if (!image) return res.status(400).json({ error: 'Image JPEG invalide ou trop volumineuse' });
  if (!selections) return res.status(400).json({ error: 'Sélections invalides' });

  let newCredits;
  try {
    const { data, error } = await supabaseAdmin.rpc('decrement_credit', { uid: user.id });
    if (error) {
      logger.error('[api/generate] Credit debit failed:', error.message);
      return res.status(500).json({ error: 'Impossible de vérifier les crédits' });
    }
    if (data === null || data === undefined || data < 0) {
      return res.status(402).json({ error: 'Crédits insuffisants', credits: 0 });
    }
    newCredits = data;
  } catch (error) {
    logger.error('[api/generate] Credit debit exception:', error?.message || 'unknown error');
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
    logger.error('[api/generate] Replicate create failed:', error?.message || 'unknown error');
    const { error: refundError } = await supabaseAdmin.rpc('add_credits', { uid: user.id, amount: 1 });
    if (refundError) {
      logger.error('[api/generate] Credit refund failed:', refundError.message);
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
      logger.error('[api/generate] Prediction cancellation failed:', cancelError?.message || 'unknown error');
    }
    const { error: refundError } = await supabaseAdmin.rpc('add_credits', { uid: user.id, amount: 1 });
    if (refundError) {
      logger.error('[api/generate] Credit refund after persistence failure failed:', refundError.message);
    }
    return res.status(500).json({ error: 'Impossible d’enregistrer la génération' });
  }

  return res.status(200).json({
    prediction: { id: prediction.id, status: prediction.status },
    credits: newCredits,
  });
}


export default withApiHandler(handler, { route: '/api/generate.js' });
