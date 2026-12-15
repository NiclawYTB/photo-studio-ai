const logger = require('../../../lib/logger');
const { withApiHandler } = require('../../../lib/apiHandler');
import Stripe from 'stripe';
import { supabaseAdmin } from '../../../lib/supabase';

const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY)
  : null;

export const config = {
  api: { bodyParser: false },
};

const MAX_WEBHOOK_BYTES = 1024 * 1024;
const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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

function expectedPayment(metadata) {
  const pack = metadata?.pack;
  if (pack === '1') return { amount: 100, credits: 5 };
  if (pack === '5') return { amount: 500, credits: 25 };
  if (pack === '10') return { amount: 1000, credits: 50 };

  const customMatch = typeof pack === 'string' && pack.match(/^custom_([1-9][0-9]{0,2})$/);
  if (!customMatch) return null;
  const euros = Number(customMatch[1]);
  if (!Number.isInteger(euros) || euros > 100) return null;
  return { amount: euros * 100, credits: euros * 5 };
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

  const signature = req.headers['stripe-signature'];
  if (typeof signature !== 'string') {
    return res.status(400).json({ error: 'Signature webhook manquante' });
  }

  let event;
  try {
    const rawBody = await getRawBody(req);
    event = stripe.webhooks.constructEvent(rawBody, signature, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (error) {
    logger.error('[api/credits/webhook] Signature/body validation failed:', error?.code || 'invalid signature');
    return res.status(400).json({ error: 'Webhook invalide' });
  }

  if (event.type !== 'checkout.session.completed') {
    return res.status(200).json({ received: true });
  }

  const session = event.data.object;
  const userId = session.metadata?.user_id;
  const expected = expectedPayment(session.metadata);
  const metadataCredits = Number(session.metadata?.credits);
  const metadataAmount = Number(session.metadata?.expected_amount);

  if (
    session.payment_status !== 'paid' ||
    session.currency !== 'eur' ||
    !USER_ID_PATTERN.test(userId || '') ||
    !expected ||
    !Number.isSafeInteger(metadataCredits) ||
    !Number.isSafeInteger(metadataAmount) ||
    metadataCredits !== expected.credits ||
    (session.metadata?.expected_amount !== undefined && metadataAmount !== expected.amount) ||
    session.amount_total !== expected.amount
  ) {
    logger.error('[api/credits/webhook] Completed checkout failed payment metadata validation');
    return res.status(400).json({ error: 'Paiement invalide' });
  }

  try {
    const { error: duplicateError } = await supabaseAdmin
      .from('processed_payments')
      .insert({ session_id: session.id });

    if (duplicateError) {
      if (duplicateError.code === '23505') {
        return res.status(200).json({ received: true, duplicate: true });
      }
      logger.error('[api/credits/webhook] Idempotency insert failed:', duplicateError.message);
      return res.status(500).json({ error: 'Impossible de traiter le paiement' });
    }

    const { error: creditError } = await supabaseAdmin
      .rpc('add_credits', { uid: userId, amount: expected.credits });

    if (creditError) {
      logger.error('[api/credits/webhook] Credit grant failed:', creditError.message);
      const { error: rollbackError } = await supabaseAdmin
        .from('processed_payments')
        .delete()
        .eq('session_id', session.id);
      if (rollbackError) {
        logger.error('[api/credits/webhook] Idempotency rollback failed:', rollbackError.message);
      }
      return res.status(500).json({ error: 'Impossible de créditer le compte' });
    }

    return res.status(200).json({ received: true });
  } catch (error) {
    logger.error('[api/credits/webhook] Unexpected processing error:', error?.message || 'unknown error');
    return res.status(500).json({ error: 'Erreur interne' });
  }
}


export default withApiHandler(handler, { route: '/api/credits/webhook.js' });
