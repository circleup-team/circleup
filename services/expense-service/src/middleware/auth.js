const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class HttpError extends Error {
  constructor(status, error, message, fieldErrors = []) {
    super(message);
    this.status = status;
    this.error = error;
    this.fieldErrors = fieldErrors;
  }
}

// The server sets app.locals.gatewayTrust (see security/gatewayTrust.js) so X-User-* headers
// count only on a connection that presented the APISIX certificate. Apps built without it
// (unit tests with fake services) trust the headers.
function isFromTrustedGateway(req) {
  const gatewayTrust = req.app?.locals?.gatewayTrust;
  return typeof gatewayTrust !== 'function' || gatewayTrust(req) === true;
}

export function extractCurrentUser(req) {
  const userId = req.header('X-User-Id')?.trim() || '';
  if (!userId) return null;

  if (!isFromTrustedGateway(req)) {
    throw new HttpError(401, 'Unauthorized', 'Identity headers are accepted only from the API gateway');
  }

  if (!UUID_RE.test(userId)) {
    throw new HttpError(401, 'Unauthorized', 'Invalid X-User-Id header');
  }

  return {
    userId,
    role: (req.header('X-User-Role')?.trim() || 'USER').toUpperCase(),
    region: req.header('X-User-Region')?.trim() || null,
    orgId: req.header('X-User-Org')?.trim() || null,
  };
}

export function requireUser(req, _res, next) {
  try {
    const user = extractCurrentUser(req);
    if (!user) {
      throw new HttpError(401, 'Unauthorized', 'Authentication required');
    }
    req.currentUser = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireAdmin(req, _res, next) {
  try {
    const user = extractCurrentUser(req);
    if (!user) {
      throw new HttpError(401, 'Unauthorized', 'Authentication required');
    }
    if (user.role !== 'ADMIN') {
      throw new HttpError(403, 'Forbidden', 'Admin role required');
    }
    req.currentUser = user;
    next();
  } catch (err) {
    next(err);
  }
}
