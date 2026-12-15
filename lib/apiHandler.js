const crypto = require('crypto');
const logger = require('./logger');
const { normalizeError, toErrorResponse } = require('./apiErrors');

function withApiHandler(handler, options = {}) {
  const route = options.route || 'unknown';

  return async function apiHandler(req, res) {
    const incoming = req.headers?.['x-request-id'];
    const requestId = typeof incoming === 'string' &&
      /^[a-zA-Z0-9._-]{1,80}$/.test(incoming)
      ? incoming
      : crypto.randomUUID();

    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    try {
      return await handler(req, res);
    } catch (error) {
      const normalized = normalizeError(error);
      logger[normalized.severity]('api.unhandled_error', {
        requestId,
        route,
        method: req.method,
        code: normalized.code,
        errorName: typeof error?.name === 'string' ? error.name : 'Error',
      });

      if (res.headersSent) return;
      return res.status(normalized.status).json(toErrorResponse(normalized, requestId));
    }
  };
}

module.exports = { withApiHandler };
