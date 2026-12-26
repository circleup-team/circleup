import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './theme.css'
import './shared/motion/motion.css'
import './index.css'
import App from './App.tsx'
import { initTheme } from './shared/theme/index.ts'
import { initPwa } from './shared/pwa/index.ts'

initTheme()
initPwa()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
