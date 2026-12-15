const logger = require('../../../lib/logger');
const { withApiHandler } = require('../../../lib/apiHandler');
import Stripe from 'stripe';
import { supabaseAdmin } from '../../../lib/supabase';
import { enforceRateLimit, methodNotAllowed, requireUser } from '../../../lib/apiSecurity';
import { isOwnedCheckoutSession, validatePaidCheckoutSession } from '../../../lib/stripeSecurity.cjs';

const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY)
  : null;
const stripeSecretKey = process.env.STRIPE_SECRET_KEY || '';
const EXPECTED_LIVE_MODE = stripeSecretKey.startsWith('sk_live_') || stripeSecretKey.startsWith('rk_live_');

async function handler(req, res) {
  if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);

  const user = await requireUser(req, res);
  if (!user) return;

  if (!(await enforceRateLimit(res, user, 'credits_status', 30, 60))) return;

  if (!stripe || !supabaseAdmin) {
    return res.status(503).json({ error: 'Service temporairement indisponible' });
  }

  const sessionId = req.query.session_id;
  if (typeof sessionId !== 'string' || sessionId.length > 255 ||
      !/^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId) ||
      !sessionId.startsWith(EXPECTED_LIVE_MODE ? 'cs_live_' : 'cs_test_')) {
    return res.status(400).json({ error: 'Identifiant de paiement invalide' });
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (!isOwnedCheckoutSession(session, user.id, EXPECTED_LIVE_MODE)) {
      return res.status(404).json({ error: 'Paiement introuvable' });
    }

    if (session.status === 'expired') {
      return res.status(200).json({ status: 'expired', credits: null });
    }

    if (session.payment_status !== 'paid') {
      return res.status(200).json({ status: 'pending', credits: null });
    }

    const payment = validatePaidCheckoutSession(session, EXPECTED_LIVE_MODE);
    if (!payment) {
      return res.status(400).json({ error: 'Données de paiement invalides' });
    }

    const { data: processed, error } = await supabaseAdmin
      .from('processed_payments')
      .select('session_id')
      .eq('session_id', session.id)
      .maybeSingle();

    if (error) {
      logger.error('[api/credits/status] Payment marker lookup failed:', error.message);
      return res.status(503).json({ error: 'Vérification du paiement temporairement indisponible' });
    }

    if (!processed) {
      return res.status(200).json({ status: 'processing', credits: null });
    }

    return res.status(200).json({ status: 'confirmed', credits: payment.credits });
  } catch (error) {
    if (error?.code === 'resource_missing' || error?.statusCode === 404) {
      return res.status(404).json({ error: 'Paiement introuvable' });
    }
    logger.error('[api/credits/status] Stripe lookup failed:', error?.type || error?.name || 'unknown error');
    return res.status(502).json({ error: 'Impossible de vérifier le paiement' });
  }
}

export default withApiHandler(handler, { route: '/api/credits/status' });
