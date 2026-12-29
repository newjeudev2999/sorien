import { ALPHA, APP_URL, EXPLORER, HOME_URL, TOKEN } from './site'
import { Seal, Wordmark } from './brand'

/** What shipped, newest first. Only things that are live. */
export const LOG: [day: string, title: string, items: string[]][] = [
  ['2026-12-29', 'Gift links', [
    'You can leave ETH at a link. Whoever opens it first signs in with a face or fingerprint, and the ETH is theirs, already inside Sorien and ready to trade.',
    'The key is in the part of the link that browsers never send to a server. On chain, a gift looks like any other private send.',
    'Links nobody has opened can be taken back, even from another device, because they come from your passkey.',
  ]],
  ['2026-12-28', 'Sorien on your phone', [
    'The terminal now works on phones, with its own layout: coins, the competition and your wallet along the bottom, and Buy and Sell always within reach.',
    'Deposits, trades, withdrawals, private sends and the leaderboard all work there. Quiet orders, exit plans and the agent still start on a computer.',
    'The activity list now keeps every trade you make and every withdrawal that leaves on its own.',
  ]],
  ['2026-12-27', 'Trade every Pons coin, stock pairs included', [
    'The Sorien trading competition: $2,000 for 20 winners, with a leaderboard that ranks volume and never shows whose trades are whose.',
    'A new vault trades every Pons coin, whether it is paired with ETH, with dollars, or with a stock like NVDA, COST or MSFT, and coins still on their launch curve too. You pay in ETH and get ETH back. The steps in between happen in one trade.',
    'Deposits and withdrawals now go up to 0.5 ETH a piece.',
    'Money in the first vault is safe. If you have some there, the terminal shows a button to take it out.',
    'The site is repainted: a new landing page and a new sign-in. The first page now arrives already drawn, so it opens much faster.',
    'Every coin ever launched on Pons can be found, by name or by contract address. New coins are read straight from the chain, so they show up as soon as they launch.',
    'The terminal is closed on phones while we fit it to small screens. Anyone with money inside can still get in.',
  ]],
  ['2026-12-26', 'Exit plans, several accounts, and a rebuilt terminal', [
    'Exit plans: set price targets and a stop loss on any coin you hold.',
    'Several accounts behind one passkey, each with its own balance, record and orders.',
    'A new buy and sell panel, and new deposit and withdraw pages. Deposits can be typed in dollars or ETH.',
    'Pulse is now a live tank of coins that move as people trade them.',
    'The $SORI page: every burn, read live from the chain and checked against it.',
  ]],
  ['2026-12-25', 'Quiet orders and flex cards', [
    'Quiet orders split a buy or a sell into uneven pieces at random times, with a price limit.',
    'Flex cards share a win or a loss without showing your wallet, your balance or the exact gain.',
    'The real $SORI is pinned and copies are blocked. You get a warning when a price is bad.',
  ]],
  ['2026-12-22', 'The alpha opens', [
    'The terminal moved to alpha.sorien.xyz and opened to everyone with a passkey.',
    'Price alerts, a watchlist, and a chart that takes the width of the screen.',
  ]],
  ['2026-12-21', 'Live on Robinhood Chain', [
    'The vault, the deposit gate and the swap adapter went live on Robinhood Chain mainnet, capped at 20 ETH. The proofs use hashes only, with no elliptic curve and no trusted setup.',
    'Our own candles, made from the chain.',
  ]],
]
const say = (d: string) => new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
export default function Changelog() {
  return <div className="docs">
    <header className="top"><a href={HOME_URL} className="brand" aria-label="Sorien home"><Seal s={34} /><Wordmark h={20} /></a>
      <nav><a href={HOME_URL}>Home</a><a href="/docs">Docs</a><a className="go small" href={ALPHA ? '#app' : APP_URL}>Trade alpha</a></nav></header>
    <div className="docs-in days"><main><h1>Changelog</h1>
      {LOG.map(([d, t, xs]) => <section key={d} id={d}><time dateTime={d}>{say(d)}</time><h2>{t}</h2><ul>{xs.map(x => <li key={x}>{x}</li>)}</ul></section>)}
      <p>Every change is public at <a href="https://github.com/newjeudev2999/sorien" target="_blank" rel="noreferrer">github.com/newjeudev2999/sorien</a>. The $SORI contract is <a href={`${EXPLORER}/token/${TOKEN.ca}`} target="_blank" rel="noreferrer">{TOKEN.ca}</a>.</p>
    </main></div>
  </div>
}
