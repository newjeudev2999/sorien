import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/funnel-display'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './styles.css'
import { Landing } from './Landing'

// The trading screen, the proofs and the chain code live in their own file. The landing page never waits for them.
const load = () => import('./App'), Terminal = lazy(load)
const hasAccount = () => { try { return localStorage.getItem('sorien.passkey') === '1' } catch { return false } }
function view0() { return location.hash === '#docs' ? 'docs' : location.hash === '#app' || (hasAccount() && !location.hash) ? 'app' : 'home' }
// Someone heading straight for the terminal needs the coin list first. It is asked for now, while the rest of the app is still downloading.
if (view0() === 'app') { (globalThis as { __early?: unknown }).__early = { cfg: fetch('/config.json').then(r => r.json()), coins: fetch('/api/tokens?sort=trending&limit=100') }; void load() }
const Docs = lazy(() => import('./Docs'))
const view = () => (location.hash === '#docs' ? 'docs' : location.hash === '#app' || (hasAccount() && !location.hash) ? 'app' : 'home')

/** The button on the landing page. Someone who already has an account here gets their passkey prompt at once, and lands inside already signed in.
 *  A new visitor goes to the screen that asks whether to create an account or use one they have, so nobody makes a second, empty account by accident. */
async function enter() {
  if (hasAccount()) try { const [{ store }] = await Promise.all([import('./store'), load()]); if (!store.seed) await store.signIn() } catch { /* the sign-in screen says what went wrong and offers another try */ }
  location.hash = 'app'
}

function Root() {
  const [at, set] = useState(view), app = at === 'app'
  useEffect(() => { const f = () => set(view()); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  useEffect(() => { scrollTo(0, 0) }, [at])
  // Once the landing page is on screen and the browser is idle, fetch the app in the background, so the button opens it at once.
  useEffect(() => { if (app) return; const t = setTimeout(() => void load(), 2500); return () => clearTimeout(t) }, [app])
  if (at === 'docs') return <Suspense fallback={<div className="booting" />}><Docs /></Suspense>
  return app ? <Suspense fallback={<div className="booting" aria-label="Entering Sorien" />}><Terminal /></Suspense> : <Landing enter={enter} />
}
createRoot(document.getElementById('root')!).render(<Root />)
