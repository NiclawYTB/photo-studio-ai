const ERROR_DEFINITIONS = {
  AUTH_REQUIRED:{status:401,message:'Authentification requise.',severity:'warn'},
  AUTH_INVALID:{status:401,message:'Authentification invalide.',severity:'warn'},
  FORBIDDEN:{status:403,message:'Accès interdit.',severity:'warn'},
  VALIDATION_ERROR:{status:400,message:'Données invalides.',severity:'info'},
  INSUFFICIENT_CREDITS:{status:402,message:'Crédits insuffisants.',severity:'info'},
  INVALID_IMAGE:{status:400,message:'Image invalide ou non prise en charge.',severity:'info'},
  GENERATION_FAILED:{status:502,message:'La génération a échoué. Réessaie plus tard.',severity:'error'},
  REPLICATE_ERROR:{status:502,message:'Le service de génération est temporairement indisponible.',severity:'error'},
  STRIPE_ERROR:{status:502,message:'Le service de paiement est temporairement indisponible.',severity:'error'},
  STORAGE_ERROR:{status:502,message:'Impossible d’accéder au stockage.',severity:'error'},
  DATABASE_ERROR:{status:500,message:'Une erreur est survenue lors de l’accès aux données.',severity:'error'},
  RATE_LIMITED:{status:429,message:'Trop de requêtes. Réessaie dans quelques instants.',severity:'warn'},
  INTERNAL_ERROR:{status:500,message:'Une erreur interne est survenue.',severity:'error'},
  SERVICE_UNAVAILABLE:{status:503,message:'Service temporairement indisponible.',severity:'error'},
  METHOD_NOT_ALLOWED:{status:405,message:'Méthode non autorisée.',severity:'info'},
  NOT_FOUND:{status:404,message:'Ressource introuvable.',severity:'info'}
};
class ApiError extends Error {
  constructor(code, options={}) {
    const definition=ERROR_DEFINITIONS[code]||ERROR_DEFINITIONS.INTERNAL_ERROR;
    super(options.message||definition.message);
    this.name='ApiError'; this.code=ERROR_DEFINITIONS[code]?code:'INTERNAL_ERROR';
    this.status=options.status||definition.status; this.severity=options.severity||definition.severity;
    this.context=options.context||{}; this.cause=options.cause;
  }
}
function normalizeError(error) {
  if(error instanceof ApiError) return error;
  const code=error&&typeof error.code==='string'?error.code:'';
  if(code.startsWith('23')||code.startsWith('42')||error?.name==='PostgrestError') return new ApiError('DATABASE_ERROR',{cause:error});
  if(error?.name==='StripeError'||error?.type?.startsWith?.('Stripe')) return new ApiError('STRIPE_ERROR',{cause:error});
  if(error?.name==='ReplicateError') return new ApiError('REPLICATE_ERROR',{cause:error});
  if(error?.name==='AbortError'||['ETIMEDOUT','ECONNRESET','ECONNREFUSED'].includes(code)) return new ApiError('SERVICE_UNAVAILABLE',{cause:error});
  return new ApiError('INTERNAL_ERROR',{cause:error});
}
function toErrorResponse(error,requestId) {
  const normalized=normalizeError(error);
  return {success:false,error:{code:normalized.code,message:normalized.message,...(requestId?{requestId}:{})}};
}
module.exports={ApiError,ERROR_DEFINITIONS,normalizeError,toErrorResponse};
