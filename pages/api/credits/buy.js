const logger = require('../../../lib/logger');
const { withApiHandler } = require('../../../lib/apiHandler');
import Stripe from 'stripe';
import { supabaseAdmin } from '../../../lib/supabase';
import { enforceRateLimit, methodNotAllowed, requireUser } from '../../../lib/apiSecurity';

const CREDITS_PER_EURO = 5;
const PACKS = {
  '1': { credits: 5, amount: 100 },
  '5': { credits: 25, amount: 500 },
  '10': { credits: 50, amount: 1000 },
};

const stripe = process.env.STRIPE_SECRET_KEY
  ? new Stripe(process.env.STRIPE_SECRET_KEY)
  : null;

async function handler(req, res) {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);

  const user = await requireUser(req, res);
  if (!user) return;

  if (!(await enforceRateLimit(res, user, 'checkout', 5, 3600))) return;

  if (!supabaseAdmin || !stripe) {
    return res.status(503).json({ error: 'Service temporairement indisponible' });
  }

  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ error: 'Corps de requête invalide' });
  }
  if (Object.keys(body).some((key) => !['pack', 'amount_eur'].includes(key))) {
    return res.status(400).json({ error: 'Propriétés de requête non autorisées' });
  }

  const { pack, amount_eur } = body;
  let amount;
  let credits;
  let label;

  if (pack === 'custom') {
    if (!Number.isInteger(amount_eur) || amount_eur < 1 || amount_eur > 100) {
      return res.status(400).json({ error: 'Montant invalide (1 à 100€, entier)' });
    }
    amount = amount_eur * 100;
    credits = amount_eur * CREDITS_PER_EURO;
    label = `Pack ${amount_eur}€`;
  } else {
    const packDef = typeof pack === 'string' && Object.hasOwn(PACKS, pack) ? PACKS[pack] : null;
    if (!packDef || amount_eur !== undefined) {
      return res.status(400).json({ error: 'Pack invalide' });
    }
    amount = packDef.amount;
    credits = packDef.credits;
    label = `Pack ${amount / 100}€`;
  }

  const appUrl = process.env.NEXT_PUBLIC_URL;
  let parsedAppUrl;
  try {
    parsedAppUrl = new URL(appUrl);
  } catch {
    logger.error('[api/credits/buy] NEXT_PUBLIC_URL is missing or invalid');
    return res.status(503).json({ error: 'Service temporairement indisponible' });
  }
  const isLocalHttp = parsedAppUrl.protocol === 'http:' && parsedAppUrl.hostname === 'localhost';
  if ((parsedAppUrl.protocol !== 'https:' && !isLocalHttp) || parsedAppUrl.username || parsedAppUrl.password) {
    return res.status(503).json({ error: 'Configuration de paiement invalide' });
  }

  try {
    const successUrl = `${parsedAppUrl.origin}/success-credits?session_id={CHECKOUT_SESSION_ID}`;

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: [{
        price_data: {
          currency: 'eur',
          product_data: {
            name: `Photo Studio · ${label}`,
            description: `${credits} génération${credits > 1 ? 's' : ''} IA`,
          },
          unit_amount: amount,
        },
        quantity: 1,
      }],
      mode: 'payment',
      client_reference_id: user.id,
      metadata: {
        user_id: user.id,
        pack: pack === 'custom' ? `custom_${amount_eur}` : pack,
        credits: String(credits),
        expected_amount: String(amount),
      },
      customer_email: user.email,
      success_url: successUrl,
      cancel_url: new URL('/buy', parsedAppUrl).toString(),
    });

    return res.status(200).json({ url: session.url });
  } catch (error) {
    logger.error('[api/credits/buy] Stripe checkout creation failed:', error?.name || 'unknown error');
    return res.status(502).json({ error: 'Impossible de créer la session de paiement' });
  }
}

export default withApiHandler(handler, { route: '/api/credits/buy' });
