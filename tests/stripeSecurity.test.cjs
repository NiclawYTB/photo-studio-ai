const test = require('node:test');
const assert = require('node:assert/strict');
const { expectedPayment, isOwnedCheckoutSession, validatePaidCheckoutSession } = require('../lib/stripeSecurity.cjs');

const USER_ID = '123e4567-e89b-42d3-a456-426614174000';

function session(overrides = {}) {
  return {
    id: 'cs_test_abc123',
    object: 'checkout.session',
    status: 'complete',
    livemode: false,
    mode: 'payment',
    client_reference_id: USER_ID,
    payment_status: 'paid',
    currency: 'eur',
    amount_total: 500,
    metadata: {
      user_id: USER_ID,
      pack: '5',
      credits: '25',
      expected_amount: '500',
    },
    ...overrides,
  };
}

test('checkout metadata maps each fixed pack to server-owned price and credits', () => {
  assert.deepEqual(expectedPayment({ pack: '1' }), { amount: 100, credits: 5 });
  assert.deepEqual(expectedPayment({ pack: '5' }), { amount: 500, credits: 25 });
  assert.deepEqual(expectedPayment({ pack: '10' }), { amount: 1000, credits: 50 });
});

test('custom checkout metadata is bounded to integer euro amounts from 1 to 100', () => {
  assert.deepEqual(expectedPayment({ pack: 'custom_100' }), { amount: 10000, credits: 500 });
  for (const pack of ['custom_0', 'custom_101', 'custom_01', 'custom_1.5', 'custom_999', 'unknown']) {
    assert.equal(expectedPayment({ pack }), null);
  }
});

test('paid checkout is accepted only when identity, mode, amount and credits match', () => {
  assert.deepEqual(validatePaidCheckoutSession(session(), false), {
    userId: USER_ID,
    credits: 25,
  });
});

test('unpaid, wrong-currency, wrong-mode and wrong-amount sessions are rejected', () => {
  assert.equal(validatePaidCheckoutSession(session({ payment_status: 'unpaid' }), false), null);
  assert.equal(validatePaidCheckoutSession(session({ object: 'payment_intent' }), false), null);
  assert.equal(validatePaidCheckoutSession(session({ status: 'open' }), false), null);
  assert.equal(validatePaidCheckoutSession(session({ currency: 'usd' }), false), null);
  assert.equal(validatePaidCheckoutSession(session({ mode: 'subscription' }), false), null);
  assert.equal(validatePaidCheckoutSession(session({ amount_total: 100 }), false), null);
  assert.equal(validatePaidCheckoutSession(session({ livemode: true }), false), null);
  assert.equal(validatePaidCheckoutSession(session(), true), null);
});

test('forged metadata and malformed Stripe session IDs are rejected', () => {
  assert.equal(validatePaidCheckoutSession(session({ id: 'not-a-session' }), false), null);
  assert.equal(validatePaidCheckoutSession(session({ id: 'cs_live_abc123' }), false), null);
  assert.equal(validatePaidCheckoutSession(session({ metadata: { ...session().metadata, credits: '025' } }), false), null);
  assert.equal(validatePaidCheckoutSession(session({ metadata: { ...session().metadata, user_id: 'other-user' } }), false), null);
  assert.equal(validatePaidCheckoutSession(session({ metadata: { ...session().metadata, credits: '500' } }), false), null);
  assert.equal(validatePaidCheckoutSession(session({ metadata: { ...session().metadata, expected_amount: '100' } }), false), null);
});

test('legacy pending checkout sessions without expected_amount remain valid when paid total matches', () => {
  const legacy = session();
  delete legacy.metadata.expected_amount;
  assert.deepEqual(validatePaidCheckoutSession(legacy, false), {
    userId: USER_ID,
    credits: 25,
  });
});

test('payment status lookup is bound to the authenticated account and Stripe mode', () => {
  const checkout = session();
  assert.equal(isOwnedCheckoutSession(checkout, USER_ID, false), true);
  assert.equal(isOwnedCheckoutSession(checkout, '123e4567-e89b-42d3-a456-426614174001', false), false);
  assert.equal(isOwnedCheckoutSession(checkout, USER_ID, true), false);
  assert.equal(isOwnedCheckoutSession({ ...checkout, client_reference_id: 'another-user' }, USER_ID, false), false);
  assert.equal(isOwnedCheckoutSession({ ...checkout, client_reference_id: '' }, USER_ID, false), false);
  assert.equal(isOwnedCheckoutSession({ ...checkout, object: 'payment_intent' }, USER_ID, false), false);
});
