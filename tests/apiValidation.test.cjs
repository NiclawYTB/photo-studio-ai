const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_IMAGE_BYTES,
  parsePredictionIds,
  validateJpegDataUrl,
  validateSelections,
  validateReplicateImageUrl,
  sanitizeReplicateOutput,
  parseBearerToken,
  isVerifiedSupabaseUser,
  isAllowedRateLimitResult,
  arePredictionIdsOwnedByUser,
  matchesPredictionId,
} = require('../lib/apiValidation.cjs');

test('prediction IDs: accepts one or several valid unique IDs', () => {
  assert.deepEqual(parsePredictionIds('pred_123,abc-456'), { ids: ['pred_123', 'abc-456'] });
});

test('prediction IDs: rejects missing, malformed, duplicate and excessive values', () => {
  assert.ok(parsePredictionIds(undefined).error);
  assert.ok(parsePredictionIds('valid,').error);
  assert.ok(parsePredictionIds('same,same').error);
  assert.ok(parsePredictionIds(Array.from({ length: 11 }, (_, i) => `id${i}`).join(',')).error);
  assert.ok(parsePredictionIds('a'.repeat(129)).error);
});

test('image validator: accepts a JPEG signature and rejects a spoofed PNG MIME', () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00, 0xff, 0xd9]).toString('base64');
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
  assert.equal(validateJpegDataUrl(`data:image/jpeg;base64,${jpeg}`), true);
  assert.equal(validateJpegDataUrl(`data:image/jpeg;base64,${png}`), false);
  assert.equal(validateJpegDataUrl('data:image/png;base64,AAAA'), false);
  assert.equal(validateJpegDataUrl('not-an-image'), false);
});

test('image validator: enforces the decoded-size limit', () => {
  const oversized = Buffer.alloc(MAX_IMAGE_BYTES + 1, 0).toString('base64');
  assert.equal(validateJpegDataUrl(`data:image/jpeg;base64,${oversized}`), false);
});

test('selection validator: accepts known selection keys and rejects unknown properties', () => {
  assert.deepEqual(validateSelections({
    category: 'vetement',
    productType: 'tshirt',
    background: null,
    support: 'flat_lay',
    lighting: 'soft_daylight',
  }), {
    category: 'vetement',
    productType: 'tshirt',
    background: null,
    support: 'flat_lay',
    lighting: 'soft_daylight',
  });
  assert.equal(validateSelections({ prompt: 'arbitrary prompt' }), null);
  assert.equal(validateSelections({ category: { nested: true } }), null);
  assert.deepEqual(validateSelections(undefined), {});
});

test('image URL validator: allows only HTTPS replicate.delivery URLs', () => {
  assert.equal(validateReplicateImageUrl('https://replicate.delivery/example.jpg'), true);
  assert.equal(validateReplicateImageUrl('http://replicate.delivery/example.jpg'), false);
  assert.equal(validateReplicateImageUrl('https://replicate.delivery.evil.test/a.jpg'), false);
  assert.equal(validateReplicateImageUrl('https://user@replicate.delivery/a.jpg'), false);
  assert.equal(validateReplicateImageUrl('https://example.com/a.jpg'), false);
});

test('Replicate output sanitizer: returns only bounded trusted image URLs', () => {
  const valid = 'https://replicate.delivery/example.jpg';
  assert.equal(sanitizeReplicateOutput(valid), valid);
  assert.equal(sanitizeReplicateOutput('https://example.com/private'), null);
  assert.deepEqual(sanitizeReplicateOutput([valid, 'https://evil.example/x', valid, valid, valid, valid]), [valid, valid, valid, valid]);
  assert.deepEqual(sanitizeReplicateOutput([]), []);
  assert.equal(sanitizeReplicateOutput(null), null);
});

test('authentication policy rejects missing, malformed, oversized and whitespace-padded bearer tokens', () => {
  assert.equal(parseBearerToken(undefined), null);
  assert.equal(parseBearerToken(''), null);
  assert.equal(parseBearerToken('Basic abc'), null);
  assert.equal(parseBearerToken('Bearer  abc'), null);
  assert.equal(parseBearerToken(`Bearer ${'a'.repeat(8193)}`), null);
  assert.equal(parseBearerToken('Bearer valid.jwt.token'), 'valid.jwt.token');
});

test('Supabase authentication fails closed for errors or malformed user responses', () => {
  assert.equal(isVerifiedSupabaseUser({ user: { id: 'user-1' } }, null), true);
  assert.equal(isVerifiedSupabaseUser({ user: { id: 'user-1' } }, { message: 'db down' }), false);
  assert.equal(isVerifiedSupabaseUser({ user: {} }, null), false);
  assert.equal(isVerifiedSupabaseUser(null, null), false);
});

test('rate-limit policy allows only a successful true RPC result', () => {
  assert.equal(isAllowedRateLimitResult(true, null), true);
  assert.equal(isAllowedRateLimitResult(false, null), false);
  assert.equal(isAllowedRateLimitResult(null, null), false);
  assert.equal(isAllowedRateLimitResult(true, { message: 'RPC failed' }), false);
});

test('generation ownership policy rejects missing, foreign, duplicate and partial ownership rows', () => {
  const ids = ['pred-a', 'pred-b'];
  assert.equal(arePredictionIdsOwnedByUser([
    { prediction_id: 'pred-a', user_id: 'user-a' },
    { prediction_id: 'pred-b', user_id: 'user-a' },
  ], ids, 'user-a'), true);
  assert.equal(arePredictionIdsOwnedByUser([
    { prediction_id: 'pred-a', user_id: 'user-a' },
    { prediction_id: 'pred-b', user_id: 'user-b' },
  ], ids, 'user-a'), false);
  assert.equal(arePredictionIdsOwnedByUser([
    { prediction_id: 'pred-a', user_id: 'user-a' },
  ], ids, 'user-a'), false);
  assert.equal(arePredictionIdsOwnedByUser([
    { prediction_id: 'pred-a', user_id: 'user-a' },
    { prediction_id: 'pred-a', user_id: 'user-a' },
  ], ids, 'user-a'), false);
});

test('Replicate response identity must match the requested prediction ID', () => {
  assert.equal(matchesPredictionId('pred-a', { id: 'pred-a' }), true);
  assert.equal(matchesPredictionId('pred-a', { id: 'pred-b' }), false);
  assert.equal(matchesPredictionId('pred-a', null), false);
});
