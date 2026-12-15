const test = require('node:test');
const assert = require('node:assert/strict');
const { ApiError, ERROR_DEFINITIONS, normalizeError, toErrorResponse } = require('../lib/apiErrors');
const { legacyErrorCode, withApiHandler } = require('../lib/apiHandler');
const { redact } = require('../lib/logger');
const { getApiErrorMessage } = require('../lib/apiClient');

test('catalogue has valid statuses, severities and public messages', () => {
  for (const [code, item] of Object.entries(ERROR_DEFINITIONS)) {
    assert.ok(item.status >= 400 && item.status <= 599, code);
    assert.ok(['debug', 'info', 'warn', 'error'].includes(item.severity), code);
    assert.ok(item.message.length > 0, code);
  }
});

test('public serialization never exposes internal messages or causes', () => {
  const response = toErrorResponse(new ApiError('INSUFFICIENT_CREDITS', {
    cause: new Error('private database password'),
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

test('Supabase, Stripe, Replicate, rate-limit and timeout errors are classified', () => {
  assert.equal(normalizeError({ code: '23505' }).code, 'DATABASE_ERROR');
  assert.equal(normalizeError({ code: 'PGRST116' }).code, 'DATABASE_ERROR');
  assert.equal(normalizeError({ name: 'StripeInvalidRequestError' }).code, 'STRIPE_ERROR');
  assert.equal(normalizeError({ type: 'StripeCardError' }).code, 'STRIPE_ERROR');
  assert.equal(normalizeError({ name: 'ReplicateError' }).code, 'REPLICATE_ERROR');
  assert.equal(normalizeError({ name: 'AbortError' }).code, 'SERVICE_UNAVAILABLE');
  assert.equal(normalizeError({ code: 'UND_ERR_CONNECT_TIMEOUT' }).code, 'SERVICE_UNAVAILABLE');
  assert.equal(normalizeError({ status: 429 }).code, 'RATE_LIMITED');
});

test('legacy API error bodies are normalized and retain safe metadata', async () => {
  const headers = {};
  const res = {
    statusCode: 0, body: null, headersSent: false,
    setHeader(name, value) { headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return body; },
  };
  const wrapped = withApiHandler(async (_req, response) => response.status(402).json({
    error: 'Crédits insuffisants', credits: 0,
  }), { route: '/api/generate' });
  await wrapped({ method: 'POST', headers: {} }, res);
  assert.equal(headers['X-Request-Id']?.length > 0, true);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error.code, 'INSUFFICIENT_CREDITS');
  assert.equal(res.body.error.message, ERROR_DEFINITIONS.INSUFFICIENT_CREDITS.message);
  assert.equal(res.body.credits, 0);
});

test('legacy provider errors are classified using route context', () => {
  assert.equal(legacyErrorCode(502, { error: 'failed' }, '/api/credits/buy'), 'STRIPE_ERROR');
  assert.equal(legacyErrorCode(502, { error: 'failed' }, '/api/status'), 'REPLICATE_ERROR');
  assert.equal(legacyErrorCode(413, { error: 'large' }, '/api/credits/webhook'), 'PAYLOAD_TOO_LARGE');
});

test('logger redacts credentials, payment data, personal data, URLs and image payloads', () => {
  const output = JSON.stringify(redact({
    authorization: 'Bearer abc123',
    stripeKey: 'sk_live_secret',
    supabaseKey: 'sb_secret_abc',
    arbitraryStripeKey: 'arbitrary-secret-value',
    arbitraryServiceKey: 'another-sensitive-value',
    image_base64: 'private-image',
    email: 'person@example.com',
    note: 'Bearer abc123 and sk_live_secret person@example.com',
    nested: { password: 'pass', card_number: '4242 4242 4242 4242' },
    url: 'https://example.test/checkout?session_id=cs_secret&token=secret',
  }));
  for (const secret of ['abc123', 'sk_live_secret', 'sb_secret_abc', 'arbitrary-secret-value', 'another-sensitive-value', 'private-image', 'person@example.com', '4242 4242 4242 4242', 'cs_secret']) {
    assert.equal(output.includes(secret), false, secret);
  }
});

test('frontend error helper supports both legacy and structured API errors', () => {
  assert.equal(getApiErrorMessage({ error: 'Ancien message' }), 'Ancien message');
  assert.equal(getApiErrorMessage({ success: false, error: { code: 'INTERNAL_ERROR', message: 'Message structuré' } }), 'Message structuré');
  assert.equal(getApiErrorMessage({}), 'Une erreur est survenue.');
  assert.equal(getApiErrorMessage(null, 'Fallback'), 'Fallback');
});
