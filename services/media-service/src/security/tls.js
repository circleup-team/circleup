import { X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Loads this service's certificate, key and the CircleUp CA from the C-01 layout
 * (`<certsDir>/<service>/<service>.crt|.key` and `<certsDir>/ca/ca.crt`), the same files
 * the Java services read through MtlsChannelFactory and MtlsServerConfig.
 *
 * Returns null when certsDir is not set. Throws when it is set but a file is missing,
 * so a misconfigured container fails at startup instead of serving without TLS.
 */
export function loadServiceTls(serviceName, certsDir) {
  if (!certsDir) {
    return null;
  }
  const read = (relative) => {
    const file = path.join(certsDir, relative);
    try {
      return fs.readFileSync(file);
    } catch (err) {
      throw new Error(`Cannot read TLS file ${file}: ${err.message}`);
    }
  };
  const ca = read(path.join('ca', 'ca.crt'));
  const tls = {
    ca,
    cert: read(path.join(serviceName, `${serviceName}.crt`)),
    key: read(path.join(serviceName, `${serviceName}.key`)),
    caCertificate: new X509Certificate(ca),
  };
  return tls;
}
