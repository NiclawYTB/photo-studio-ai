const crypto = require('crypto');
const logger = require('./logger');
const { ApiError, normalizeError, toErrorResponse } = require('./apiErrors');

function legacyErrorCode(status, body, route) {
  const explicit = body && typeof body.code === 'string' ? body.code.toUpperCase() : '';
  const known = {
    UNAUTHENTICATED: 'AUTH_REQUIRED',
    INVALID_TOKEN: 'AUTH_INVALID',
    METHOD_NOT_ALLOWED: 'METHOD_NOT_ALLOWED',
    RATE_LIMITED: 'RATE_LIMITED',
  };
  if (known[explicit]) return known[explicit];
  if (status === 401) {
    const message = String(body?.error || '').toLowerCase();
    return message.includes('requise') || message.includes('manquante') ? 'AUTH_REQUIRED' : 'AUTH_INVALID';
  }
  if (status === 402) return 'INSUFFICIENT_CREDITS';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 405) return 'METHOD_NOT_ALLOWED';
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 502) return route.includes('/credits/') ? 'STRIPE_ERROR' : 'REPLICATE_ERROR';
  if (status === 503) return 'SERVICE_UNAVAILABLE';
  if (status === 500) {
    const message = String(body?.error || '').toLowerCase();
    if (message.includes('interne')) return 'INTERNAL_ERROR';
    if (message.includes('crédit') || message.includes('profil') || message.includes('génération') || message.includes('paiement')) return 'DATABASE_ERROR';
    return 'INTERNAL_ERROR';
  }
  if (status === 400) return 'VALIDATION_ERROR';
  return 'INTERNAL_ERROR';
}

function withApiHandler(handler, options = {}) {
  const route = options.route || 'unknown';
  return async function apiHandler(req, res) {
    const incoming = req.headers?.['x-request-id'];
    const requestId = typeof incoming === 'string' && /^[a-zA-Z0-9._-]{1,80}$/.test(incoming)
      ? incoming : crypto.randomUUID();

    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    const originalJson = res.json.bind(res);

    res.json = (body) => {
      if (body && typeof body === 'object' && typeof body.error === 'string' && body.success !== false) {
        const code = legacyErrorCode(res.statusCode || 500, body, route);
        const normalized = toErrorResponse(new ApiError(code), requestId);
        if (Number.isSafeInteger(body.credits)) normalized.credits = body.credits;
        res.setHeader('Cache-Control', 'no-store');
        return originalJson(normalized);
      }
      if (body && body.success === false && body.error && typeof body.error === 'object') {
        return originalJson({ ...body, error: { ...body.error, requestId: body.error.requestId || requestId } });
      }
      return originalJson(body);
    };

    try {
      return await handler(req, res);
    } catch (error) {
      const normalized = normalizeError(error);
      logger[normalized.severity]('api.unhandled_error', {
        requestId, route, method: req.method,
        code: normalized.code,
        errorName: typeof error?.name === 'string' ? error.name : 'Error',
        providerStatus: Number.isInteger(error?.status) ? error.status : undefined,
      });
      if (res.headersSent) return;
      return res.status(normalized.status).json(toErrorResponse(normalized, requestId));
    }
  };
}

module.exports = { withApiHandler, legacyErrorCode };
