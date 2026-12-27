import { useEffect, useState } from 'react'
import { Board } from './Board'
import { Seal, Wordmark } from './brand'
import type { Board as B } from './contest'
import { APP_URL, TOKEN } from './site'

/** The board for anyone with the link. No account needed to look. */
export default function ContestPage() {
  const [b, set] = useState<B | null>(null), [usd, setUsd] = useState(0), [bad, setBad] = useState(false)
  useEffect(() => {
    document.title = 'The Sorien trading competition'; let on = true
    const load = async () => { try { const cfg = await (await fetch('/config.json')).json(), [r, t] = await Promise.all([fetch(`${cfg.relayer}/contest`), fetch(`${cfg.api ?? ''}/api/tokens?addresses=${TOKEN.ca}`).then(r => r.json()).catch(() => null)]); if (!r.ok) throw 0; const j = await r.json(); if (on) { set(j); setBad(false); if (t?.tokens?.[0]?.quote?.usd) setUsd(t.tokens[0].quote.usd) } } catch { if (on) setBad(true) } }
    void load(); const t = setInterval(() => { if (!document.hidden) void load() }, 30_000); return () => { on = false; clearInterval(t) }
  }, [])
  return <div className="landing soripage contestpage">
    <header className="top"><a href="/" className="brand" aria-label="Sorien home"><Seal s={34} /><Wordmark h={20} /></a>
      <nav><a href="/#how">How it works</a><a href="/sori">$SORI</a><a href="/contest" aria-current="page">Competition</a><a className="go small" href={APP_URL.startsWith('#') ? '/' + APP_URL : APP_URL}>Trade alpha</a></nav></header>
    <main><Board b={b} usd={usd} bad={bad} /></main>
  </div>
}
