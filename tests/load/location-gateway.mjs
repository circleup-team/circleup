// Generate a separate APISIX profile for TC-LOC-06. Never edit the shared gateway.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [, , output, profile = 'small'] = process.argv;
const settings = { small: [2, 225], medium: [4, 220], fast: [2, 300] };
if (!output || !Object.hasOwn(settings, profile)) {
  throw new Error('Usage: node tests/load/location-gateway.mjs <new-directory> [small|medium|fast]');
}
const [workers, rate] = settings[profile];
function source(name) {
  return readFileSync(new URL('../../infra/apisix/' + name, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
}

const template = source('config.yaml');
const routes = source('apisix.yaml');
const marker = '  http_configuration_snippet: |';
if (!template.includes(marker) || !template.includes('nginx_config:\n') ||
    !routes.includes('    forward-auth:\n') || !routes.includes('      ssl_verify: true')) {
  throw new Error('APISIX templates changed. Check the load profile before running.');
}

// Rate-limit only position PUTs. The timer in k6 starts before admission to this queue.
// The empty map key excludes all other routes from the nginx limit_req zone.
const config = template.replace('nginx_config:\n', 'nginx_config:\n  worker_processes: ' + workers + '\n')
  .replace(marker, `  http_server_configuration_snippet: |
    limit_req zone=location_updates burst=500;
    limit_req_status 429;
    limit_req_log_level info;
  http_configuration_snippet: |
    map "$request_method:$uri" $location_update_key {
      default "";
      ~^PUT:/api/v1/location/shares/[^/]+/position$ location;
    }
    limit_req_zone $location_update_key zone=location_updates:1m rate=${rate}r/s;`);

// Reuse TLS connections only. Every request still goes through forward-auth.
const verify = '      uri: https://auth-service:8081/api/v1/auth/verify\n      ssl_verify: true\n';
if (!routes.includes(verify)) throw new Error('No matching forward-auth configuration.');
const pooled = routes.replaceAll(verify, verify + '      keepalive_pool: 512\n');
mkdirSync(output);
writeFileSync(join(output, 'config.yaml'), config, { flag: 'wx' });
writeFileSync(join(output, 'apisix.yaml'), pooled, { flag: 'wx' });
