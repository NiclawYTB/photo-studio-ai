import Stripe from 'stripe';
import { supabaseAdmin } from '../../../lib/supabase';

const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY)
  : null;
export const config = { api: { bodyParser: false } };

const MAX_WEBHOOK_BYTES = 1024 * 1024;
const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function getRawBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_WEBHOOK_BYTES) {
      const error = new Error('Webhook body too large');
      error.code = 'BODY_TOO_LARGE';
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function expectedPack(packId) {
  if (packId === '1') return { amount: 100, credits: 5 };
  if (packId === '5') return { amount: 500, credits: 25 };
  if (packId === '10') return { amount: 1000, credits: 50 };
  const match = typeof packId === 'string' && packId.match(/^custom_([1-9][0-9]{0,2})$/);
  if (!match) return null;
  const euros = Number(match[1]);
  if (euros < 1 || euros > 100) return null;
  return { amount: euros * 100, credits: euros * 5 };
}

function validatePaidSession(session) {
  const userId = session.metadata?.user_id;
  const pack = expectedPack(session.metadata?.pack);
  const metadataCredits = Number(session.metadata?.credits);
  if (
    session.object !== 'checkout.session' ||
    session.mode !== 'payment' ||
    session.status !== 'complete' ||
    session.payment_status !== 'paid' ||
    session.currency !== 'eur' ||
    !USER_ID_PATTERN.test(userId || '') ||
    session.client_reference_id !== userId ||
    !pack ||
    !Number.isSafeInteger(metadataCredits) ||
    metadataCredits !== pack.credits ||
    session.amount_total !== pack.amount
  ) return null;
  return { userId, credits: pack.credits, amount: pack.amount, packId: session.metadata.pack };
}

async function applyPaidSession(session, event) {
  const verified = validatePaidSession(session);
  if (!verified) {
    const error = new Error('Stripe Checkout session failed server-side validation');
    error.code = 'INVALID_PAID_SESSION';
    throw error;
  }

  const { data, error } = await supabaseAdmin.rpc('apply_stripe_checkout', {
    p_session_id: session.id,
    p_event_id: event.id,
    p_user_id: verified.userId,
    p_credits: verified.credits,
    p_amount: verified.amount,
    p_currency: 'eur',
  });
  if (error) throw error;

  console.info(JSON.stringify({
    level: 'info',
    event: data?.applied ? 'stripe.payment.credits_granted' : 'stripe.payment.duplicate',
    stripe_event_id: event.id,
    session_id: session.id,
    user_id: verified.userId,
    credits: verified.credits,
  }));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Méthode non autorisée' });
  }
  if (!stripe || !supabaseAdmin || !process.env.STRIPE_WEBHOOK_SECRET) {
    console.error('[stripe.webhook] Required configuration is missing');
    return res.status(503).json({ error: 'Service temporairement indisponible' });
  }

  let event;
  try {
    const signature = req.headers['stripe-signature'];
    if (typeof signature !== 'string') return res.status(400).json({ error: 'Signature manquante' });
    const rawBody = await getRawBody(req);
    event = stripe.webhooks.constructEvent(rawBody, signature, process.env.STRIPE_WEBHOOK_SECRET);
  } catch (error) {
    console.error(JSON.stringify({
      level: 'warn',
      event: 'stripe.webhook.signature_or_body_invalid',
      code: error?.code || 'INVALID_SIGNATURE',
    }));
    return res.status(error?.code === 'BODY_TOO_LARGE' ? 413 : 400).json({ error: 'Webhook invalide' });
  }

  try {
    if (event.type === 'checkout.session.completed' ||
        event.type === 'checkout.session.async_payment_succeeded') {
      const session = event.data.object;
      if (session.payment_status !== 'paid') {
        console.info(JSON.stringify({
          level: 'info', event: 'stripe.payment.awaiting_async_confirmation',
          stripe_event_id: event.id, session_id: session.id,
        }));
        return res.status(200).json({ received: true, pending: true });
      }
      await applyPaidSession(session, event);
      return res.status(200).json({ received: true });
    }

    if (event.type === 'checkout.session.async_payment_failed') {
      console.warn(JSON.stringify({
        level: 'warn', event: 'stripe.payment.async_failed',
        stripe_event_id: event.id, session_id: event.data.object.id,
      }));
      return res.status(200).json({ received: true });
    }

    if (event.type === 'charge.refunded') {
      const charge = event.data.object;
      if (typeof charge.payment_intent !== 'string') {
        console.warn(JSON.stringify({ level: 'warn', event: 'stripe.refund.session_not_found', charge_id: charge.id }));
        return res.status(200).json({ received: true, manual_review: true });
      }
      const sessions = await stripe.checkout.sessions.list({ payment_intent: charge.payment_intent, limit: 1 });
      const session = sessions.data[0];
      if (!session) {
        console.warn(JSON.stringify({ level: 'warn', event: 'stripe.refund.session_not_found', charge_id: charge.id }));
        return res.status(200).json({ received: true, manual_review: true });
      }
      const fullRefund = charge.refunded === true;
      const { data, error } = await supabaseAdmin.rpc('record_stripe_refund', {
        p_session_id: session.id,
        p_event_id: event.id,
        p_full_refund: fullRefund,
      });
      if (error) throw error;
      console.info(JSON.stringify({
        level: 'info',
        event: fullRefund ? 'stripe.refund.credits_revoked' : 'stripe.refund.partial_recorded',
        stripe_event_id: event.id,
        session_id: session.id,
        credits_revoked: data?.credits_revoked ?? 0,
      }));
      return res.status(200).json({ received: true });
    }

    return res.status(200).json({ received: true, ignored: true });
  } catch (error) {
    console.error(JSON.stringify({
      level: 'error',
      event: 'stripe.webhook.processing_failed',
      stripe_event_id: event.id,
      type: event.type,
      code: error?.code || 'PROCESSING_ERROR',
      message: error?.message || 'unknown error',
    }));
    return res.status(500).json({ error: 'Traitement du webhook impossible' });
  }
}
