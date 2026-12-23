// Docker HEALTHCHECK: GET /health on this container. With certificates (Docker Compose) it
// connects over HTTPS with the service's own certificate, because the REST port accepts only
// clients with a certificate from the CircleUp CA, and it verifies the server certificate.
import http from 'node:http';
import https from 'node:https';
import { config } from './config.js';
import { loadServiceTls } from './security/tls.js';

const finish = (healthy) => process.exit(healthy ? 0 : 1);

try {
  const tls = loadServiceTls(config.serviceName, config.certsDir);
  const options = { host: 'localhost', port: config.port, path: '/health', timeout: 4000 };
  const client = tls ? https : http;
  if (tls) {
    Object.assign(options, { ca: tls.ca, cert: tls.cert, key: tls.key });
  }
  const req = client.get(options, (res) => {
    res.resume();
    finish(res.statusCode === 200);
  });
  req.on('timeout', () => req.destroy(new Error('timeout')));
  req.on('error', () => finish(false));
} catch {
  finish(false);
}
