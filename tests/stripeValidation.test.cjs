const test = require('node:test');
const assert = require('node:assert/strict');
const { getStripePack, resolveStripePack } = require('../lib/stripePacks.cjs');
const { validatePaidSession } = require('../lib/stripeValidation.cjs');

const USER_ID = '123e4567-e89b-42d3-a456-426614174000';
const TEST_SECRET = 'sk_test_example';

function validSession(overrides = {}) {
  return {
    id: 'cs_test_abc123',
    object: 'checkout.session',
    mode: 'payment',
    status: 'complete',
    payment_status: 'paid',
    currency: 'eur',
    livemode: false,
    client_reference_id: USER_ID,
    amount_total: 500,
    metadata: { user_id: USER_ID, pack: '5', credits: '25' },
    ...overrides,
  };
}

test('server pack catalogue computes fixed and custom packs in cents', () => {
  assert.deepEqual(getStripePack('5'), { id: '5', credits: 25, amount: 500 });
  assert.deepEqual(getStripePack('custom_100'), { id: 'custom_100', credits: 500, amount: 10000 });
  assert.equal(getStripePack('custom_101'), null);
  assert.equal(getStripePack('05'), null);
  assert.equal(getStripePack(5), null);
});

test('checkout body accepts only a valid pack definition', () => {
  assert.deepEqual(resolveStripePack({ pack: '1' }), { id: '1', credits: 5, amount: 100 });
  assert.deepEqual(resolveStripePack({ pack: 'custom', amount_eur: 7 }), {
    id: 'custom_7', credits: 35, amount: 700,
  });
  assert.equal(resolveStripePack({ pack: '5', amount_eur: 1 }), null);
  assert.equal(resolveStripePack({ pack: 'custom', amount_eur: 1.5 }), null);
  assert.equal(resolveStripePack({ pack: 'custom', amount_eur: 0 }), null);
  assert.equal(resolveStripePack({ pack: 'custom', amount_eur: 101 }), null);
  assert.equal(resolveStripePack({ pack: '__proto__' }), null);
  assert.equal(resolveStripePack([]), null);
});

test('paid Checkout session is accepted only when all server expectations match', () => {
  assert.deepEqual(validatePaidSession(validSession(), TEST_SECRET), {
    userId: USER_ID, credits: 25, amount: 500, packId: '5',
  });
});

test('rejects unpaid, incomplete, wrong-currency, wrong-mode and wrong-environment sessions', () => {
  for (const patch of [
    { payment_status: 'unpaid' },
    { status: 'open' },
    { mode: 'subscription' },
    { currency: 'usd' },
    { livemode: true },
    { object: 'payment_intent' },
  ]) assert.equal(validatePaidSession(validSession(patch), TEST_SECRET), null);
});

test('rejects mismatched user, pack, credit count, amount and session identifier', () => {
  const cases = [
    { client_reference_id: '123e4567-e89b-42d3-a456-426614174001' },
    { metadata: { user_id: USER_ID, pack: '5', credits: '50' } },
    { metadata: { user_id: USER_ID, pack: '10', credits: '50' } },
    { amount_total: 100 },
    { id: 'cs_test_invalid/id' },
    { metadata: { user_id: 'not-a-uuid', pack: '5', credits: '25' } },
  ];
  for (const patch of cases) assert.equal(validatePaidSession(validSession(patch), TEST_SECRET), null);
});

test('live mode must match the configured Stripe secret key', () => {
  const live = validSession({ id: 'cs_live_abc123', livemode: true });
  assert.ok(validatePaidSession(live, 'sk_live_example'));
  assert.equal(validatePaidSession(live, TEST_SECRET), null);
});
