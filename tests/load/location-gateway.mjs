// Generate a separate APISIX profile for TC-LOC-06. Never edit the shared gateway.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [, , output, profile = 'bounded'] = process.argv;
const settings = { small: [2, 225], medium: [4, 220], fast: [2, 300], bounded: [4, null] };
if (!output || !Object.hasOwn(settings, profile)) {
  throw new Error('Usage: node tests/load/location-gateway.mjs <new-directory> [small|medium|fast|bounded]');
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
const baseConfig = template.replace('nginx_config:\n', 'nginx_config:\n  worker_processes: ' + workers + '\n');
const config = rate === null ? baseConfig : baseConfig.replace(marker, `  http_server_configuration_snippet: |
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
// The pre-function runs before forward-auth. Release in log phase on success,
// denial or upstream error. No user-controlled text is interpolated into Lua.
const admission = `    serverless-pre-function:
      phase: access
      functions:
      - |
        local permits = require("ngx.semaphore").new(3)
        return function(conf, ctx)
          if ngx.req.get_method() ~= "PUT" or
             not ngx.var.uri:match("^/api/v1/location/shares/[^/]+/position$") then
            return
          end
          if not permits:wait(3) then
            return 503, "Position queue busy"
          end
          ctx.position_permit = permits
        end
    serverless-post-function:
      phase: log
      functions:
      - |
        return function(conf, ctx)
          if ctx.position_permit then
            ctx.position_permit:post(1)
            ctx.position_permit = nil
          end
        end
`;
function boundedRoutes() {
  const route = '- id: location-protected-user\n';
  const start = routes.indexOf(route);
  const end = routes.indexOf('\n- id:', start + route.length);
  if (start < 0 || end < 0) throw new Error('Missing location route');
  const block = routes.slice(start, end);
  const auth = '    forward-auth:\n' + verify;
  if (!block.includes(auth) || block.includes('serverless-')) {
    throw new Error('Unexpected location authorization chain');
  }
  return routes.slice(0, start) +
    block.replace(auth, admission + auth + '      keepalive_pool: 16\n') + routes.slice(end);
}
const pooled = profile === 'bounded'
  ? boundedRoutes()
  : routes.replaceAll(verify, verify + '      keepalive_pool: 512\n');
mkdirSync(output);
writeFileSync(join(output, 'config.yaml'), config, { flag: 'wx' });
writeFileSync(join(output, 'apisix.yaml'), pooled, { flag: 'wx' });
