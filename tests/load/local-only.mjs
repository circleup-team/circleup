// k6 cannot import infra/scripts/stack-safety.mjs (no Node modules), so the load tests check here.
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1|apisix|host\.docker\.internal)(:\d+)?(\/|$)/;

export function assertLocalBase(base, env) {
  if (!LOCAL.test(base) && env.ALLOW_SERVER_SMOKE !== '1') {
    throw new Error(`Refusing to load ${base}: it is not this computer. See docs/runbooks/deploy.md.`);
  }
}
