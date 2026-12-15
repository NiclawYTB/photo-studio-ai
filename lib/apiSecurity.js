import { supabaseAdmin } from './supabase';
const logger = require('./logger');
const { ApiError, toErrorResponse } = require('./apiErrors');

export async function requireUser(req, res) {
  const authorization = req.headers?.authorization;
  const match = typeof authorization === 'string'
    ? authorization.match(/^Bearer\s+([^\s]+)$/i)
    : null;

  if (!match) {
    res.status(401).json(toErrorResponse(new ApiError('AUTH_REQUIRED'), req.requestId));
    return null;
  }
  if (!supabaseAdmin) {
    logger.error('auth.supabase_unavailable', {
      requestId: req.requestId,
      route: typeof req.url === 'string' ? req.url.split('?')[0] : 'unknown',
    });
    res.status(503).json(toErrorResponse(new ApiError('SERVICE_UNAVAILABLE'), req.requestId));
    return null;
  }

  try {
    const { data, error } = await supabaseAdmin.auth.getUser(match[1]);
    if (error || !data?.user) {
      res.status(401).json(toErrorResponse(new ApiError('AUTH_INVALID'), req.requestId));
      return null;
    }
    return data.user;
  } catch (error) {
    logger.error('auth.verification_failed', {
      requestId: req.requestId,
      errorName: typeof error?.name === 'string' ? error.name : 'Error',
    });
    res.status(503).json(toErrorResponse(new ApiError('SERVICE_UNAVAILABLE'), req.requestId));
    return null;
  }
}

export function methodNotAllowed(res, allowed) {
  res.setHeader('Allow', allowed.join(', '));
  return res.status(405).json(toErrorResponse(new ApiError('METHOD_NOT_ALLOWED')));
}
