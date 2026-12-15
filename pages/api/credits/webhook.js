const logger = require('../../../lib/logger');
const { withApiHandler } = require('../../../lib/apiHandler');
import Stripe from 'stripe';
import { supabaseAdmin } from '../../../lib/supabase';
import { validatePaidCheckoutSession } from '../../../lib/stripeSecurity.cjs';

const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY)
  : null;

export const config = {
  api: { bodyParser: false },
};

const MAX_WEBHOOK_BYTES = 1024 * 1024;
const stripeSecretKey = process.env.STRIPE_SECRET_KEY || '';
const EXPECTED_LIVE_MODE = stripeSecretKey.startsWith('sk_live_') || stripeSecretKey.startsWith('rk_live_');

async function getRawBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_WEBHOOK_BYTES) {
      const error = new Error('Webhook body too large');
      error.code = 'BODY_TOO_LARGE';
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Méthode non autorisée' });
  }

  if (!stripe || !supabaseAdmin || !process.env.STRIPE_WEBHOOK_SECRET) {
    logger.error('[api/credits/webhook] Stripe/Supabase webhook configuration is incomplete');
    return res.status(503).json({ error: 'Service temporairement indisponible' });
  }

  res.setHeader('Cache-Control', 'no-store');
  const contentLength = Number(req.headers['content-length'] || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_WEBHOOK_BYTES) {
    return res.status(413).json({ error: 'Webhook trop volumineux' });
  }

  const signature = req.headers['stripe-signature'];
  if (typeof signature !== 'string') {
    return res.status(400).json({ error: 'Signature webhook manquante' });
  }

  let event;
  try {
    const rawBody = await getRawBody(req);
    event = stripe.webhooks.constructEvent(rawBody, signature, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (error) {
    if (error?.code === 'BODY_TOO_LARGE') {
      return res.status(413).json({ error: 'Webhook trop volumineux' });
    }
    logger.error('[api/credits/webhook] Signature/body validation failed:', error);
    return res.status(400).json({ error: 'Webhook invalide' });
  }

  if (event.livemode !== EXPECTED_LIVE_MODE) {
    logger.error('[api/credits/webhook] Stripe event mode does not match configured secret mode');
    return res.status(400).json({ error: 'Mode de paiement invalide' });
  }

  if (event.type !== 'checkout.session.completed') {
    return res.status(200).json({ received: true });
  }

  const session = event.data.object;
  const payment = validatePaidCheckoutSession(session, EXPECTED_LIVE_MODE);
  if (!payment) {
    logger.error('[api/credits/webhook] Completed checkout failed payment validation');
    return res.status(400).json({ error: 'Paiement invalide' });
  }
  const { userId, credits } = payment;

  try {
    const { data: granted, error: grantError } = await supabaseAdmin.rpc(
      'grant_credits_for_payment',
      {
        p_session_id: session.id,
        p_user_id: userId,
        p_amount: credits,
      }
    );

    if (grantError) {
      logger.error('[api/credits/webhook] Atomic credit grant failed:', grantError);
      return res.status(500).json({ error: 'Impossible de traiter le paiement' });
    }

    if (granted === false) {
      return res.status(200).json({ received: true, duplicate: true });
    }
    if (granted !== true) {
      logger.error('[api/credits/webhook] Atomic credit grant returned an invalid result');
      return res.status(500).json({ error: 'Impossible de traiter le paiement' });
    }

    return res.status(200).json({ received: true });
  } catch (error) {
    logger.error('[api/credits/webhook] Unexpected processing error:', error);
    return res.status(500).json({ error: 'Erreur interne' });
  }
}

export default withApiHandler(handler, { route: '/api/credits/webhook' });
