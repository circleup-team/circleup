import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    // The LiveKit call room (livekit-client + components) is a lazy chunk of ~690 kB that only
    // loads when a call is joined; the main bundle stays small.
    chunkSizeWarningLimit: 800,
  },
})
