import Replicate from 'replicate';
import { supabaseAdmin } from '../../../lib/supabase';

const replicate = new Replicate({ auth: process.env.REPLICATE_API_TOKEN });

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service indisponible' });

  const token = req.headers.authorization?.replace(/^Bearer\\s+/, '');
  if (!token) return res.status(401).json({ error: 'Authentification requise' });

  const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(token);
  if (authError || !user) return res.status(401).json({ error: 'Token invalide' });

  const predictionId = req.body?.prediction_id;
  if (typeof predictionId !== 'string' || !predictionId.trim() || predictionId.length > 200) {
    return res.status(400).json({ error: 'prediction_id invalide' });
  }

  const { data: generation, error: lookupError } = await supabaseAdmin
    .from('generations')
    .select('id, status, billing_status')
    .eq('prediction_id', predictionId)
    .eq('user_id', user.id)
    .maybeSingle();

  if (lookupError) {
    console.error('Generation failure lookup failed', { code: lookupError.code });
    return res.status(503).json({ error: 'Vérification de la génération impossible' });
  }
  if (!generation) return res.status(404).json({ error: 'Génération introuvable' });
  if (generation.billing_status === 'refunded' || generation.status === 'refunded') {
    return res.status(200).json({ ok: true, refunded: true });
  }
  if (generation.status === 'succeeded') {
    return res.status(409).json({ error: 'Cette génération est déjà terminée avec succès' });
  }

  let prediction;
  try {
    prediction = await replicate.predictions.get(predictionId);
  } catch (error) {
    console.error('Replicate status verification failed', { predictionId, message: error?.message });
    return res.status(503).json({ error: 'Statut Replicate non vérifiable; aucun remboursement effectué' });
  }

  if (!['failed', 'canceled'].includes(prediction.status)) {
    return res.status(409).json({ error: 'Replicate ne confirme pas un échec définitif' });
  }

  const { error: updateError } = await supabaseAdmin
    .from('generations')
    .update({
      status: 'failed',
      billing_status: 'refund_pending',
      finished_at: new Date().toISOString(),
      error_code: prediction.status,
    })
    .eq('id', generation.id)
    .eq('user_id', user.id)
    .neq('billing_status', 'refunded');

  if (updateError) {
    console.error('Could not mark generation as failed', { code: updateError.code });
    return res.status(503).json({ error: 'Échec confirmé; remboursement à réessayer' });
  }

  const { data: balance, error: refundError } = await supabaseAdmin.rpc(
    'refund_generation_credit',
    { p_user_id: user.id, p_generation_id: generation.id, p_reason: `Replicate ${prediction.status}` }
  );

  if (refundError) {
    console.error('Generation refund pending', { generationId: generation.id, code: refundError.code });
    return res.status(503).json({ error: 'Échec confirmé; remboursement en attente de réconciliation' });
  }

  return res.status(200).json({ ok: true, refunded: true, credits: balance });
}
