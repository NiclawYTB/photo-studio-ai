import Stripe from 'stripe';
import { supabaseAdmin } from '../../../lib/supabase';
import { methodNotAllowed, requireUser } from '../../../lib/apiSecurity';
import { resolveStripePack } from '../../../lib/stripePacks';

mport Stripe from 'stripe';
import { supabaseAdmin } from '../../../lib/supabase';
import { methodNotAllowed, requireUser } from '../../../lib/apiSecurity';
import { resolveStripePack } from '../../../lib/stripePacks';

const PACKS = Object.freeze({
  '1': { credits: 5, amount: 100 },
  '5': { credits: 25, amount: 500 },
  '10': { credits: 50, amount: 1000 },
});
const CUSTOM_MIN_EUR = 1;
const CUSTOM_MAX_EUR = 100;
const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY)
  : null;

export default async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);

  const user = await requireUser(req, res);
  if (!user) return;

  if (!supabaseAdmin || !stripe || !process.env.NEXT_PUBLIC_URL) {
    console.error('[stripe.checkout] Payment configuration incomplete');
    return res.status(503).json({ error: 'Service de paiement indisponible' });
  }

  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => !['pack', 'amount_eur'].includes(key))) {
    return res.status(400).json({ error: 'Requête invalide' });
  }

  const pack = resolveStripePack(body);
  if (!pack) return res.status(400).json({ error: 'Pack ou montant invalide' });

  const idempotencyKey = req.headers['idempotency-key'];
  if (typeof idempotencyKey !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idempotencyKey)) {
    return res.status(400).json({ error: 'Clé de requête idempotente invalide' });
  }

  let appUrl;
  try {
    appUrl = new URL(process.env.NEXT_PUBLIC_URL);
  } catch {
    console.error('[stripe.checkout] NEXT_PUBLIC_URL is invalid');
    return res.status(503).json({ error: 'Configuration de paiement invalide' });
  }
  if (appUrl.protocol !== 'https:' && appUrl.hostname !== 'localhost') {
    return res.status(503).json({ error: 'Configuration de paiement invalide' });
  }

  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      client_reference_id: user.id,
      customer_email: user.email,
      line_items: [{
        price_data: {
          currency: 'eur',
          unit_amount: pack.amount,
          product_data: {
            name: `Photo Studio · Pack ${pack.id}`,
            description: `${pack.credits} crédits de génération`,
          },
        },
        quantity: 1,
      }],
      metadata: {
        user_id: user.id,
        pack: pack.id,
        credits: String(pack.credits),
      },
      payment_intent_data: {
        metadata: { user_id: user.id, pack: pack.id },
      },
      success_url: `${appUrl.origin}/success-credits?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: new URL('/buy?cancelled=1', appUrl).toString(),
    }, {
      idempotencyKey: `checkout:${user.id}:${idempotencyKey}`,
    });

    console.info(JSON.stringify({
      level: 'info',
      event: 'stripe.checkout.session_created',
      session_id: session.id,
      user_id: user.id,
      pack: pack.id,
      amount: pack.amount,
      currency: 'eur',
    }));

    return res.status(200).json({ url: session.url });
  } catch (error) {
    console.error(JSON.stringify({
      level: 'error',
      event: 'stripe.checkout.session_creation_failed',
      user_id: user.id,
      message: error?.message || 'unknown error',
    }));
    return res.status(502).json({ error: 'Impossible de créer la session de paiement' });
  }
}
