const test = require('node:test');
const assert = require('node:assert/strict');
const {
  MAX_IMAGE_BYTES,
  parsePredictionIds,
  validateJpegDataUrl,
  validateSelections,
  validateReplicateImageUrl,
  sanitizeReplicateOutput,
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
