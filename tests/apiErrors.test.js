const test = require('node:test');
const assert = require('node:assert/strict');
const { ApiError, ERROR_DEFINITIONS, normalizeError, toErrorResponse } = require('../lib/apiErrors');
const { redact } = require('../lib/logger');

test('catalogue has valid statuses, severities and public messages', () => {
  for (const [code, item] of Object.entries(ERROR_DEFINITIONS)) {
    assert.ok(item.status >= 400 && item.status <= 599, code);
    assert.ok(['debug', 'info', 'warn', 'error'].includes(item.severity), code);
    assert.ok(item.message.length > 0, code);
  }
});

test('ApiError serializes a stable code and request ID without custom messages', () => {
  const response = toErrorResponse(new ApiError('INSUFFICIENT_CREDITS', {
    message: 'private database password',
  }), 'req-1');
  assert.equal(response.success, false);
  assert.equal(response.error.code, 'INSUFFICIENT_CREDITS');
  assert.equal(response.error.message, ERROR_DEFINITIONS.INSUFFICIENT_CREDITS.message);
  assert.equal(response.error.requestId, 'req-1');
  assert.equal(JSON.stringify(response).includes('private database'), false);
});

test('unknown exceptions never expose internal messages', () => {
  const response = toErrorResponse(normalizeError(new Error('private database connection string')));
  assert.equal(response.error.code, 'INTERNAL_ERROR');
  assert.equal(JSON.stringify(response).includes('private database'), false);
});

test('Supabase, Stripe, Replicate and network errors are classified', () => {
  assert.equal(normalizeError({ code: '23505' }).code, 'DATABASE_ERROR');
  assert.equal(normalizeError({ code: 'PGRST116' }).code, 'DATABASE_ERROR');
  assert.equal(normalizeError({ name: 'StripeInvalidRequestError' }).code, 'STRIPE_ERROR');
  assert.equal(normalizeError({ type: 'StripeCardError' }).code, 'STRIPE_ERROR');
  assert.equal(normalizeError({ name: 'ReplicateError' }).code, 'REPLICATE_ERROR');
  assert.equal(normalizeError({ name: 'AbortError' }).code, 'SERVICE_UNAVAILABLE');
  assert.equal(normalizeError({ code: 'UND_ERR_CONNECT_TIMEOUT' }).code, 'SERVICE_UNAVAILABLE');
  assert.equal(normalizeError({ status: 429 }).code, 'RATE_LIMITED');
});

test('logger redacts credentials, payment data, personal data and image payloads', () => {
  const output = JSON.stringify(redact({
    authorization: 'Bearer abc123',
    stripeKey: 'sk_live_secret',
    image_base64: 'private-image',
    email: 'person@example.com',
    note: 'Bearer abc123 and sk_live_secret person@example.com',
    nested: { password: 'pass', card_number: '4242 4242 4242 4242' },
    url: 'https://example.test/checkout?session_id=cs_secret&token=secret',
  }));
  for (const secret of ['abc123', 'sk_live_secret', 'private-image', 'person@example.com', '4242 4242 4242 4242', 'cs_secret']) {
    assert.equal(output.includes(secret), false, secret);
  }
});
