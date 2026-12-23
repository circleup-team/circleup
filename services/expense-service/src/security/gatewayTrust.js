const CLIENT_AUTH_OID = '1.3.6.1.5.5.7.3.2';

/**
 * Node.js counterpart of libs/common ApisixGatewayTrustVerifier.
 *
 * APISIX presents its own certificate (SAN DNS:apisix, issued by the CircleUp CA) on every
 * HTTPS upstream request. The X-User-* identity headers are believed only on a TLS connection
 * that presented that certificate, so a caller who reaches this service directly inside
 * circleup-net cannot pose as another user.
 *
 * @param {import('node:crypto').X509Certificate} caCertificate the CircleUp CA
 * @returns {(req: import('node:http').IncomingMessage) => boolean}
 */
export function createApisixGatewayTrust(caCertificate) {
  if (!caCertificate || !caCertificate.ca) {
    return failClosedGatewayTrust;
  }
  return (req) => {
    const socket = req.socket;
    if (!socket || !socket.encrypted || !socket.authorized || typeof socket.getPeerX509Certificate !== 'function') {
      return false;
    }
    try {
      const leaf = socket.getPeerX509Certificate();
      if (!leaf || leaf.ca) {
        return false;
      }
      const now = Date.now();
      if (now < Date.parse(leaf.validFrom) || now > Date.parse(leaf.validTo)) {
        return false;
      }
      if (!leaf.checkIssued(caCertificate) || !leaf.verify(caCertificate.publicKey)) {
        return false;
      }
      const extKeyUsage = leaf.extKeyUsage ?? leaf.keyUsage;
      if (!Array.isArray(extKeyUsage) || !extKeyUsage.includes(CLIENT_AUTH_OID)) {
        return false;
      }
      const names = (leaf.subjectAltName || '').split(',').map((name) => name.trim());
      return names.includes('DNS:apisix');
    } catch {
      return false;
    }
  };
}

export function failClosedGatewayTrust() {
  return false;
}

/** Only for local development without certificates (CIRCLEUP_INSECURE_DEV=true). */
export function allowAllGatewayTrust() {
  return true;
}
