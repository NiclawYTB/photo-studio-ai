// Server-only canonical Stripe pack catalogue. Never import this into browser code.
const FIXED_PACKS = Object.freeze({
  '1': Object.freeze({ id: '1', credits: 5, amount: 100 }),
  '5': Object.freeze({ id: '5', credits: 25, amount: 500 }),
  '10': Object.freeze({ id: '10', credits: 50, amount: 1000 }),
});

export function getStripePack(packId) {
  if (typeof packId !== 'string') return null;
  if (Object.prototype.hasOwnProperty.call(FIXED_PACKS, packId)) return FIXED_PACKS[packId];

  const match = packId.match(/^custom_([1-9][0-9]{0,2})$/);
  if (!match) return null;
  const euros = Number(match[1]);
  if (!Number.isSafeInteger(euros) || euros < 1 || euros > 100) return null;
  return { id: packId, credits: euros * 5, amount: euros * 100 };
}

export function resolveStripePack(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  if (body.pack === 'custom') {
    if (!Number.isSafeInteger(body.amount_eur) || body.amount_eur < 1 || body.amount_eur > 100) return null;
    return getStripePack(`custom_${body.amount_eur}`);
  }
  if (body.amount_eur !== undefined) return null;
  return getStripePack(body.pack);
}
