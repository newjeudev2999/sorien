import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/funnel-display'
import '@fontsource-variable/funnel-sans'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './styles.css'
import { Landing } from './Landing'

// The trading screen, the proofs and the chain code live in their own file. The landing page never waits for them.
const load = () => import('./App'), Terminal = lazy(load)
const hasAccount = () => { try { return localStorage.getItem('sorien.passkey') === '1' } catch { return false } }
const wantApp = () => location.hash === '#app' || (hasAccount() && location.hash !== '#home')

function Root() {
  const [app, set] = useState(wantApp)
  useEffect(() => { const f = () => set(wantApp()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  useEffect(() => { scrollTo(0, 0) }, [app])
  // Once the landing page is on screen and the browser is idle, fetch the app in the background, so the button opens it at once.
  useEffect(() => { if (app) return; const t = setTimeout(() => void load(), 2500); return () => clearTimeout(t) }, [app])
  return app ? <Suspense fallback={<div className="booting" aria-label="Opening Sorien" />}><Terminal /></Suspense> : <Landing enter={() => { location.hash = 'app' }} />
}
createRoot(document.getElementById('root')!).render(<Root />)
