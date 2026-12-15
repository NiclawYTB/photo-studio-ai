import { supabaseAdmin } from '../../../lib/supabase';

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end();
  if (!supabaseAdmin) return res.status(503).json({ error: 'Service indisponible' });

  const token = req.headers.authorization?.replace(/^Bearer\s+/, '');
  if (!token) return res.status(401).json({ error: 'Authentification requise' });

  const { data: { user }, error: authErr } = await supabaseAdmin.auth.getUser(token);
  if (authErr || !user) return res.status(401).json({ error: 'Token invalide' });

  const { prediction_id, image_url } = req.body || {};
  if (typeof prediction_id !== 'string' || !prediction_id ||
      typeof image_url !== 'string' || !image_url) {
    return res.status(400).json({ error: 'prediction_id et image_url requis' });
  }

  const { data, error } = await supabaseAdmin
    .from('generations')
    .update({ image_url, status: 'succeeded', finished_at: new Date().toISOString() })
    .eq('prediction_id', prediction_id)
    .eq('user_id', user.id)
    .neq('status', 'refunded')
    .select('id');

  if (error) {
    console.error('Generation completion update failed', { code: error.code });
    return res.status(503).json({ error: 'Impossible de finaliser la génération' });
  }
  if (!data?.length) return res.status(404).json({ error: 'Génération introuvable' });

  return res.status(200).json({ ok: true });
}
