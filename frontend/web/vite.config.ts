import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import basicSsl from '@vitejs/plugin-basic-ssl'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type ProxyOptions } from 'vite'

/** config/feature-flags.env at the root of the repository, shared with the services. */
function readFeatureFlags(): Record<string, string> {
  const text = readFileSync(new URL('../../config/feature-flags.env', import.meta.url), 'utf8')
  return Object.fromEntries([...text.matchAll(/^([A-Z_]+)=(\S*)/gm)].map(([, name, value]) => [name, value]))
}

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

/**
 * `node --test` runs the test files side by side, each with its own Vite. They must not share a
 * cache with each other or with a running dev server, whose files they would replace.
 */
const testCacheDir = process.env.NODE_TEST_CONTEXT
  ? join(tmpdir(), 'circleup-web-tests', basename(process.argv[1] ?? 'test'))
  : undefined

/**
 * `npm run dev` serves the app on http://localhost:5173 and the browser calls APISIX directly.
 *
 * `npm run dev:lan` (mode `lan`, D-14) is for testing on a phone: the app is served over HTTPS on
 * every network interface (phones only allow the camera and microphone on HTTPS pages), and this
 * server proxies the gateway (`/api`, `/ws`) and LiveKit signalling (`/livekit`), so the phone
 * only has to trust one address. `.env.lan` points the app at those paths.
 */
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const lan = mode === 'lan'
  const gateway = env.CIRCLEUP_GATEWAY_URL || 'https://localhost:9443'
  const livekit = env.CIRCLEUP_LIVEKIT_URL || 'http://localhost:7880'
  const gatewayOrigin = new URL(gateway).origin

  // APISIX CORS and Group Service's WebSocket accept localhost origins only; a phone's page has the
  // laptop's LAN address, so requests leave this proxy with the gateway's own origin instead.
  const toGateway = (ws = false): ProxyOptions => ({
    target: gateway,
    changeOrigin: true,
    secure: false, // local APISIX uses a self-signed certificate
    ws,
    configure: (proxy) => {
      proxy.on('proxyReq', (req) => req.setHeader('origin', gatewayOrigin))
      proxy.on('proxyReqWs', (req) => req.setHeader('origin', gatewayOrigin))
    },
  })

  return {
    cacheDir: testCacheDir,
    define: {
      __FEATURE_FLAGS__: JSON.stringify(readFeatureFlags()),
      __APP_VERSION__: JSON.stringify(version),
    },
    plugins: [react(), ...(lan ? [basicSsl({ name: 'circleup-lan-dev' })] : [])],
    server: {
      host: lan ? true : undefined,
      proxy: {
        '/api': toGateway(),
        '/ws/': toGateway(true),
        // Presigned photo uploads/downloads; APISIX forwards them to MinIO.
        '/circleup-media/': toGateway(),
        '/livekit': {
          target: livekit,
          changeOrigin: true,
          ws: true,
          rewrite: (path) => path.replace(/^\/livekit/, '') || '/',
        },
      },
    },
    build: {
      // The LiveKit call room (livekit-client + components) is a lazy chunk of ~690 kB that only
      // loads when a call is joined; the main bundle stays small.
      chunkSizeWarningLimit: 800,
    },
  }
})
