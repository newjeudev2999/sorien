import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import '@fontsource-variable/funnel-display'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
import './styles.css'
import { Landing } from './Landing'
import { Door, PhoneSoon } from './Door'
import { ALPHA, APP_URL, HOME_URL, MAIN, TOKEN } from './site'

// The trading screen, the proofs and the chain code live in their own file. The landing page never waits for them.
const load = () => import('./App'), Terminal = lazy(load)
const hasAccount = () => { try { return localStorage.getItem('sorien.passkey') === '1' } catch { return false } }
// Old links to the terminal on the main address, and the way home from the alpha one, both lead across.
const cross = () => { if (MAIN && location.hash === '#app') location.replace(APP_URL); if (ALPHA && location.hash === '#home') location.replace(HOME_URL) }
cross()
function view() { const p = location.pathname.replace(/\/$/, ''); return p === '/sori' ? 'sori' : p === '/contest' || p === '/competition' ? 'contest' : p === '/volume' ? 'volume' : p === '/changelog' ? 'changes' : p === '/docs' || location.hash === '#docs' ? 'docs' : ALPHA || (!MAIN && (location.hash === '#app' || (hasAccount() && !location.hash))) ? 'app' : 'home' }
// Someone heading straight for the terminal needs the coin list first. It is asked for now, while the rest of the app is still downloading.
// Phones stay closed while the new layout is tried on real ones. Opening ?phone=1 once lets a phone in, and it stays let in.
const phone = matchMedia('(pointer:coarse)').matches && Math.min(screen.width, screen.height) < 600
const letIn = () => { try { if (new URLSearchParams(location.search).get('phone') === '1') localStorage.setItem('sorien.phone', '1'); return localStorage.getItem('sorien.phone') === '1' || (sessionStorage.getItem('sorien.phone') === '1' && (hasAccount() || !!sessionStorage.getItem('sorien.session'))) } catch { return false } }
const fetchAhead = () => { (globalThis as { __early?: unknown }).__early = { cfg: fetch('/config.json').then(r => r.json()), coins: fetch('/api/tokens?sort=trending&limit=100'), ours: TOKEN.ca ? fetch(`/api/tokens?addresses=${TOKEN.ca}`) : null }; void load() }
if (view() === 'app' && (!phone || letIn())) fetchAhead()
const ContestPage = lazy(() => import('./ContestPage')), VolumePage = lazy(() => import('./VolumePage')), Docs = lazy(() => import('./Docs')), Sori = lazy(() => import('./Sori')), Changelog = lazy(() => import('./Changelog'))

const signedIn = () => { try { return !!sessionStorage.getItem('sorien.session') } catch { return false } }
/** The door while the terminal downloads. A tap on it is remembered and carried out the moment it can be. */
function Waiting() {
  const [busy, set] = useState<'' | 'new' | 'in'>('')
  return <Door back={hasAccount()} busy={busy} go={kind => { (globalThis as { __knock?: unknown }).__knock = { kind, at: Date.now() }; set(kind) }} />
}
function Root() {
  const [at, set] = useState(view), app = at === 'app', [open, setOpen] = useState(() => !phone || letIn())
  useEffect(() => { const f = () => { cross(); set(view()) }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, [])
  useEffect(() => { scrollTo({ top: 0, behavior: 'instant' }) }, [at])
  // Once the landing page is on screen and the browser is idle, fetch the app in the background, so the button opens it at once.
  useEffect(() => { if (app || MAIN || !open) return; const t = setTimeout(() => void load(), 2500); return () => clearTimeout(t) }, [app])
  if (at === 'docs') return <Suspense fallback={<div className="booting" />}><Docs /></Suspense>
  if (at === 'changes') return <Suspense fallback={<div className="booting" />}><Changelog /></Suspense>
  if (at === 'contest') return <Suspense fallback={<div className="booting" />}><ContestPage /></Suspense>
  if (at === 'volume') return <Suspense fallback={<div className="booting" />}><VolumePage /></Suspense>
  if (at === 'sori') return <Suspense fallback={<div className="booting" />}><Sori /></Suspense>
  if (app && !open) return <PhoneSoon known={hasAccount()} open={() => { try { sessionStorage.setItem('sorien.phone', '1') } catch { /* private mode */ } fetchAhead(); setOpen(true) }} />
  return app ? <Suspense fallback={signedIn() ? <div className="booting" aria-label="Entering Sorien" /> : <Waiting />}><Terminal /></Suspense> : <Landing />
}
const show = () => { flushSync(() => createRoot(document.getElementById('root')!).render(<Root />)); document.documentElement.classList.remove('elsewhere', 'known', 'phone') }
// The docs and the changelog also arrive already drawn, and stay on screen until their code is here.
const here = location.pathname.replace(/\/$/, '')
if (here === '/docs') void import('./Docs').then(show, show); else if (here === '/changelog') void import('./Changelog').then(show, show); else show()
