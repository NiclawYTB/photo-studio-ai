import { randomUUID } from 'crypto';
import Replicate from 'replicate';
import { supabaseAdmin } from '../../lib/supabase';
import { buildPrompt } from '../../lib/promptOptions';

const replicate = new Replicate({ auth: process.env.REPLICATE_API_TOKEN });

export const config = {
  api: { bodyParser: { sizeLimit: '15mb' } },
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service indisponible' });

  const token = req.headers.authorization?.replace(/^Bearer\s+/, '');
  if (!token) return res.status(401).json({ error: 'Authentification requise' });

  const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(token);
  if (authErr || !user) return res.status(401).json({ error: 'Token invalide' });

  const { image, selections } = req.body || {};
  if (typeof image !== 'string' || !image) {
    return res.status(400).json({ error: 'Image requise' });
  }

  const generationId = randomUUID();
  const normalizedSelections = selections && typeof selections === 'object' && !Array.isArray(selections)
    ? selections
    : {};

  // Atomically reserve the credit, create the generation and write the ledger entry.
  const { data: newCredits, error: reserveError } = await supabaseAdmin.rpc(
    'reserve_generation_credit',
    { p_user_id: user.id, p_generation_id: generationId, p_selections: normalizedSelections }
  );

  if (reserveError) {
    // A duplicate generation ID or database failure is not safe to treat as a balance issue.
    console.error('Credit reservation failed', { generationId, code: reserveError.code });
    return res.status(503).json({ error: 'Impossible de réserver le crédit' });
  }
  if (newCredits === null || newCredits === undefined) {
    return res.status(402).json({ error: 'Crédits insuffisants', credits: 0 });
  }

  let prediction;
  try {
    prediction = await replicate.predictions.create({
      model: 'black-forest-labs/flux-kontext-pro',
      input: {
        prompt: buildPrompt(normalizedSelections),
        input_image: image,
        output_format: 'jpg',
        output_quality: 90,
      },
    });
  } catch (err) {
    // Do NOT refund blindly: a timeout/connection loss can happen after Replicate
    // accepted the prediction. Keep the reservation for reconciliation.
    console.error('Replicate creation outcome requires reconciliation', {
      generationId,
      message: err?.message || 'unknown error',
    });
    return res.status(502).json({
      error: 'Résultat de la demande incertain. La génération sera vérifiée avant tout remboursement.',
      generation_id: generationId,
      credits: newCredits,
    });
  }

  const { error: updateError } = await supabaseAdmin
    .from('generations')
    .update({
      prediction_id: prediction.id,
      status: prediction.status === 'succeeded' ? 'succeeded' : 'processing',
      finished_at: prediction.status === 'succeeded' ? new Date().toISOString() : null,
    })
    .eq('id', generationId)
    .eq('user_id', user.id);

  if (updateError) {
    // The generation row and debit already exist. Never issue an unsafe refund here.
    console.error('Could not persist Replicate prediction id', {
      generationId,
      predictionId: prediction.id,
      code: updateError.code,
    });
    return res.status(503).json({
      error: 'Génération créée mais synchronisation en attente.',
      generation_id: generationId,
      credits: newCredits,
    });
  }

  return res.status(200).json({
    prediction: { id: prediction.id, status: prediction.status },
    generation_id: generationId,
    credits: newCredits,
  });
}
