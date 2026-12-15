const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_PREDICTION_IDS = 10;
const PREDICTION_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const SELECTION_KEYS = new Set(['category', 'productType', 'background', 'support', 'lighting']);

function isPredictionId(value) {
  return typeof value === 'string' && PREDICTION_ID_PATTERN.test(value);
}

function parsePredictionIds(rawIds) {
  if (typeof rawIds !== 'string' || rawIds.length > 1300) {
    return { error: 'Paramètre ids invalide' };
  }
  const ids = rawIds.split(',');
  if (
    ids.length < 1 ||
    ids.length > MAX_PREDICTION_IDS ||
    ids.some((id) => !PREDICTION_ID_PATTERN.test(id)) ||
    new Set(ids).size !== ids.length
  ) {
    return { error: `Fournir entre 1 et ${MAX_PREDICTION_IDS} identifiants valides et uniques` };
  }
  return { ids };
}

function validateJpegDataUrl(value) {
  if (typeof value !== 'string' || value.length > Math.ceil(MAX_IMAGE_BYTES * 4 / 3) + 128) {
    return false;
  }
  const match = value.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) return false;

  const encoded = match[1];
  const bytes = Buffer.from(encoded, 'base64');
  return (
    bytes.length >= 4 &&
    bytes.length <= MAX_IMAGE_BYTES &&
    bytes.toString('base64') === encoded &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff &&
    bytes[bytes.length - 1] === 0xd9
  );
}

function validateSelections(value) {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (Object.keys(value).some((key) => !SELECTION_KEYS.has(key))) return null;
  for (const entry of Object.values(value)) {
    if (entry !== null && (typeof entry !== 'string' || entry.length > 64)) return null;
  }
  return value;
}

function validateReplicateImageUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      url.hostname === 'replicate.delivery' &&
      !url.username &&
      !url.password &&
      !url.port;
  } catch {
    return false;
  }
}

function sanitizeReplicateOutput(output) {
  if (output == null) return null;
  const isArray = Array.isArray(output);
  const candidates = isArray ? output : [output];
  const safeUrls = candidates.filter(validateReplicateImageUrl).slice(0, 4);
  return isArray ? safeUrls : (safeUrls[0] || null);
}


function parseBearerToken(authorization) {
  if (typeof authorization !== 'string') return null;
  const match = authorization.match(/^Bearer ([^\\s]+)$/i);
  return match && match[1].length <= 8192 ? match[1] : null;
}

function isVerifiedSupabaseUser(data, error) {
  return !error && Boolean(data?.user && typeof data.user.id === 'string' && data.user.id.length > 0);
}

function isAllowedRateLimitResult(data, error) {
  return !error && typeof data === 'boolean' && data;
}

function arePredictionIdsOwnedByUser(rows, requestedIds, userId) {
  if (!Array.isArray(rows) || !Array.isArray(requestedIds) || typeof userId !== 'string') return false;
  const ownedIds = new Set(
    rows.filter((row) => row?.user_id === userId && typeof row.prediction_id === 'string')
      .map((row) => row.prediction_id)
  );
  return ownedIds.size === requestedIds.length && requestedIds.every((id) => ownedIds.has(id));
}

function matchesPredictionId(requestedId, prediction) {
  return typeof requestedId === 'string' && prediction?.id === requestedId;
}

module.exports = {
  MAX_IMAGE_BYTES,
  isPredictionId,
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
};
