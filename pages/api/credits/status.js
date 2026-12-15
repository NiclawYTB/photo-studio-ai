import Stripe from 'stripe';
import { supabaseAdmin } from '../../../lib/supabase';
import { methodNotAllowed, requireUser } from '../../../lib/apiSecurity';

const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY)
  : null;

export default async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
  const user = await requireUser(req, res);
  if (!user) return;
  if (!stripe || !supabaseAdmin) return res.status(503).json({ error: 'Service indisponible' });

  const sessionId = req.query.session_id;
  if (typeof sessionId !== 'string' || !/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId)) {
    return res.status(400).json({ error: 'Session invalide' });
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.metadata?.user_id !== user.id || session.client_reference_id !== user.id ||
        session.livemode !== /^(sk|rk)_live_/.test(process.env.STRIPE_SECRET_KEY || '')) {
      return res.status(404).json({ error: 'Paiement introuvable' });
    }

    const { data: payment, error } = await supabaseAdmin
      .from('stripe_credit_payments')
      .select('credits, status, credits_revoked')
      .eq('session_id', session.id)
      .maybeSingle();
    if (error) {
      console.error('[stripe.status] Payment lookup failed:', error.code || 'DATABASE_ERROR');
      return res.status(500).json({ error: 'Impossible de vérifier le paiement' });
    }

    if (payment?.status === 'refunded') {
      return res.status(200).json({ status: 'refunded', credits: 0 });
    }
    if (payment?.status === 'paid' || payment?.status === 'partial_refund') {
      return res.status(200).json({ status: 'confirmed', credits: payment.credits });
    }
    if (session.payment_status === 'paid' && session.status === 'complete') {
      return res.status(200).json({ status: 'processing', credits: null });
    }
    if (session.status === 'expired') {
      return res.status(200).json({ status: 'expired', credits: 0 });
    }
    return res.status(200).json({ status: 'pending', credits: null });
  } catch (error) {
    if (error?.statusCode === 404) return res.status(404).json({ error: 'Session de paiement introuvable' });
    console.error('[stripe.status] Stripe session lookup failed:', error?.type || error?.code || 'STRIPE_ERROR');
    return res.status(502).json({ error: 'Vérification du paiement temporairement impossible' });
  }
}
