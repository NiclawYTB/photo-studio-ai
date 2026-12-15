const ERROR_DEFINITIONS = Object.freeze({
  AUTH_REQUIRED: { status: 401, message: 'Authentification requise.', severity: 'warn' },
  AUTH_INVALID: { status: 401, message: 'Authentification invalide.', severity: 'warn' },
  FORBIDDEN: { status: 403, message: 'Accès interdit.', severity: 'warn' },
  VALIDATION_ERROR: { status: 400, message: 'Données invalides.', severity: 'info' },
  INSUFFICIENT_CREDITS: { status: 402, message: 'Crédits insuffisants.', severity: 'info' },
  INVALID_IMAGE: { status: 400, message: 'Image invalide ou non prise en charge.', severity: 'info' },
  GENERATION_FAILED: { status: 502, message: 'La génération a échoué. Réessaie plus tard.', severity: 'error' },
  REPLICATE_ERROR: { status: 502, message: 'Le service de génération est temporairement indisponible.', severity: 'error' },
  STRIPE_ERROR: { status: 502, message: 'Le service de paiement est temporairement indisponible.', severity: 'error' },
  STORAGE_ERROR: { status: 502, message: 'Impossible d’accéder au stockage.', severity: 'error' },
  DATABASE_ERROR: { status: 500, message: 'Une erreur est survenue lors de l’accès aux données.', severity: 'error' },
  RATE_LIMITED: { status: 429, message: 'Trop de requêtes. Réessaie dans quelques instants.', severity: 'warn' },
  INTERNAL_ERROR: { status: 500, message: 'Une erreur interne est survenue.', severity: 'error' },
  SERVICE_UNAVAILABLE: { status: 503, message: 'Service temporairement indisponible.', severity: 'error' },
  METHOD_NOT_ALLOWED: { status: 405, message: 'Méthode non autorisée.', severity: 'info' },
  NOT_FOUND: { status: 404, message: 'Ressource introuvable.', severity: 'info' },
});

class ApiError extends Error {
  constructor(code, options = {}) {
    const safeCode = Object.hasOwn(ERROR_DEFINITIONS, code) ? code : 'INTERNAL_ERROR';
    const definition = ERROR_DEFINITIONS[safeCode];
    // The internal cause/message is deliberately never used as a public message.
    super(definition.message);
    this.name = 'ApiError';
    this.code = safeCode;
    this.status = definition.status;
    this.severity = definition.severity;
    this.cause = options.cause;
    this.context = options.context && typeof options.context === 'object' ? options.context : {};
  }
}

function normalizeError(error) {
  if (error instanceof ApiError) return error;

  const code = typeof error?.code === 'string' ? error.code.toUpperCase() : '';
  const name = typeof error?.name === 'string' ? error.name.toLowerCase() : '';
  const type = typeof error?.type === 'string' ? error.type.toLowerCase() : '';
  const rawType = typeof error?.rawType === 'string' ? error.rawType.toLowerCase() : '';

  if (code === 'BODY_TOO_LARGE' || code === 'ERR_BODY_TOO_LARGE') {
    return new ApiError('VALIDATION_ERROR', { cause: error });
  }
  if (code === 'PGRST116' || code.startsWith('PGRST') ||
      /^(08|23|28|40|42|53)/.test(code) ||
      name.includes('postgrest') || name.includes('postgres')) {
    return new ApiError('DATABASE_ERROR', { cause: error });
  }
  if (name.includes('stripe') || type.startsWith('stripe') || rawType.startsWith('stripe')) {
    return new ApiError('STRIPE_ERROR', { cause: error });
  }
  if (name.includes('replicate')) {
    return new ApiError('REPLICATE_ERROR', { cause: error });
  }
  if (code === '429' || error?.status === 429) {
    return new ApiError('RATE_LIMITED', { cause: error });
  }
  if (name === 'aborterror' ||
      ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED',
       'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT'].includes(code)) {
    return new ApiError('SERVICE_UNAVAILABLE', { cause: error });
  }
  return new ApiError('INTERNAL_ERROR', { cause: error });
}

function toErrorResponse(error, requestId) {
  const normalized = normalizeError(error);
  const definition = ERROR_DEFINITIONS[normalized.code];
  return {
    success: false,
    error: {
      code: normalized.code,
      message: definition.message,
      ...(typeof requestId === 'string' ? { requestId } : {}),
    },
  };
}

module.exports = { ApiError, ERROR_DEFINITIONS, normalizeError, toErrorResponse };
