const { getStripePack } = require('./stripePacks.cjs');

const USER_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SESSION_ID_PATTERN = /^cs_(test|live)_[A-Za-z0-9]+$/;

function validatePaidSession(session, stripeSecretKey) {
  if (!session || typeof session !== 'object') return null;

  const userId = session.metadata?.user_id;
  const pack = getStripePack(session.metadata?.pack);
  const expectedLiveMode = /^(sk|rk)_live_/.test(stripeSecretKey || '');

  if (
    session.object !== 'checkout.session' ||
    !SESSION_ID_PATTERN.test(session.id || '') ||
    session.mode !== 'payment' ||
    session.status !== 'complete' ||
    session.payment_status !== 'paid' ||
    session.currency !== 'eur' ||
    session.livemode !== expectedLiveMode ||
    typeof userId !== 'string' ||
    !USER_ID_PATTERN.test(userId) ||
    session.client_reference_id !== userId ||
    !pack ||
    session.metadata?.credits !== String(pack.credits) ||
    session.amount_total !== pack.amount
  ) return null;

  return { userId, credits: pack.credits, amount: pack.amount, packId: pack.id };
}

module.exports = { validatePaidSession };
