import { ALPHA, APP_URL, HOME_URL, TOKEN } from './site'
import { useEffect, useState } from 'react'
import { Seal, Wordmark } from './brand'

const SCAN = 'https://robinhoodchain.blockscout.com/address/'
type Contracts = { vault: string; gate: string; adapter: string; version?: number }

/** Everything the landing page leaves out, in plain words. One page, one list of sections on the side. */
const DOCS: [id: string, title: string, body: (c?: Contracts) => React.ReactNode][] = [
  ['what', 'What Sorien is', () => <>
    <p>Sorien is a private trading terminal on Robinhood Chain. You put ETH into a shared vault and trade coins from inside it. The chain sees the vault trading. It doesn't see which trades, deposits or withdrawals are yours.</p>
    <p>Every proof is made from hashes alone. There's no elliptic curve in them and no trusted setup.</p></>],
  ['in', 'In: deposits', c => <>
    <p>Each deposit gets its own address, worked out on your device and used once. ETH sent there can only become your private balance or go back to a refund wallet you choose.</p>
    <p>Deposits come in fixed sizes: {(c?.version ?? 1) >= 2 ? '0.005, 0.02, 0.05, 0.1, 0.2, 0.3, 0.4 and 0.5' : '0.005, 0.02 and 0.05'} ETH. If everyone uses the same sizes, a deposit can't be matched to a withdrawal by its amount. You can type any amount in dollars or ETH. It's rounded to the nearest 0.005 ETH and goes in as a few of those pieces from one payment, each with its own small network fee.</p></>],
  ['inside', 'Inside: trades', c => <>
    <p>When you buy or sell, your browser makes a proof that you own enough to pay for the trade. A relayer sends it from its own wallet, {(c?.version ?? 1) >= 2 ? <>and the vault trades through the pools your browser picked. That works for every Pons coin, whether it's paired with ETH, a stock or a dollar, or is still on its launch curve.</> : <>and the vault swaps in the coin's own pool.</>} No wallet of yours signs anything.</p>
    <p>{(c?.version ?? 1) >= 2 ? 'You pay in ETH and get ETH back. Only Pons coins are listed. Other tokens on Robinhood Chain aren\'t supported yet.' : 'Sorien trades launchpad coins paired with ETH. Coins that only live in other pools aren\'t supported yet.'}</p></>],
  ['out', 'Out: withdrawals', () => <>
    <p>Withdrawals of the same size leave together on the ferry. On chain it's one transaction with several identical riders. A ferry leaves once three people are aboard.</p>
    <p>You can also leave alone, at once. That's faster, and easier to pick out.</p></>],
  ['sees', 'What the chain sees', () => <>
    <table><thead><tr><th>Public</th><th>Private</th></tr></thead><tbody>
      <tr><td>Deposits: the wallet that paid and the size</td><td>Who made a trade</td></tr>
      <tr><td>Trades: the coin and the size</td><td>Balances</td></tr>
      <tr><td>Withdrawals: the wallet and the size</td><td>Private sends: who and how much</td></tr>
    </tbody></table>
    <p>The relayer sees your IP address and could match it to what you send it. It keeps no request logs. Privacy also depends on how many people use the vault. With a handful, it is weak.</p></>],
  ['fees', 'Fees', () => <>
    <p>The platform fee is 0%. Each trade pays its own network fee out of the trade itself, so you never need gas in a wallet. That fee is small, and the app shows it before you confirm.</p>
    <p>The coin's pool charges its own swap fee, set by the launchpad. You'd pay the same trading there directly. It isn't Sorien's and none of it comes to us.</p></>],
  ['proofs', 'The proofs', () => <>
    <p>Most crypto privacy runs on BN254, a curve the Ethereum Foundation now calls insecure. Sorien's proofs don't use it. They're hash-based, about 87 KB each, and your device makes one in a few seconds.</p>
    <p>Notes you send to someone else are locked with both X25519 and ML-KEM, NIST's post-quantum standard. Both have to be broken to read one.</p>
    <p>The wallets on Robinhood Chain still sign with ECDSA, like every EVM chain. That part is the chain's to upgrade. The vault's owner key and the deposit refund keys are ECDSA today too.</p></>],
  ['safety', 'Is it safe?', c => <>
    <p>We wrote the proof system ourselves and nobody outside has audited it yet. A bug in it could empty the vault.</p>
    <p>So the vault is capped at 20 ETH, a limit fixed when it was deployed that nobody can raise. Only a quarter of the vault, or {(c?.version ?? 1) >= 2 ? '1.5' : '0.25'} ETH if that's more, can leave in any hour. Only put in what you can afford to lose.</p></>],
  ['account', 'Your account', () => <>
    <p>Your account is a passkey. There's no email, no seed phrase and no wallet to connect. If the passkey syncs through iCloud Keychain or Google Password Manager, any of your devices opens the account.</p>
    <p>If the passkey itself is gone, so is the balance. Nobody can reset it, because nobody else ever has it.</p></>],
  ['accounts', 'Several accounts', () => <>
    <p>One passkey can hold up to 10 accounts. Tap the account name at the top to add one or switch. Each has its own balance, its own profit and loss and its own orders, and exit plans, quiet orders and agents keep running on the ones you aren't looking at.</p>
    <p>On chain nothing ties them together, and Move ETH sends between them privately for one network fee. You can still link them yourself, by paying into two from the same wallet or withdrawing both to the same one.</p>
    <p>Names stay on your device. Sign in somewhere new and any account that has been used comes back without its name. They all depend on the same passkey, so if that's gone, every one of them is gone.</p></>],
  ['quiet', 'Quiet orders', () => <>
    <p>A big trade moves the price and stands out. Pick Quietly and Sorien cuts yours into 4, 8 or 16 uneven pieces, then trades them at random times over the stretch you choose. If the price goes too far against you, it waits.</p>
    <p>Every piece is still a public trade in the pool. People can see the vault trading a coin, they just don't see one big order or whose it is. Each piece pays its own network fee.</p>
    <p>It runs in your browser, so the tab has to stay open. If it closes, the order stops there and the rest of your money is still in your balance.</p></>],
  ['exits', 'Exit plans', () => <>
    <p>Pick a coin you hold, tap Sell, then Exit plan. Choose your targets, like half at 2x, and a stop loss if you want one. Sorien watches the price and sells for you.</p>
    <p>A target only sells when you'd really get that much back after fees. A stop needs two readings in a row, so one odd trade can't set it off. In a fast crash you can still get less than your stop price.</p>
    <p>It runs in your browser, so the tab has to stay open. If it's closed, nothing sells, and that includes your stop loss. When you come back and the price has passed one of your lines, it asks before it sells.</p></>],
  ['competition', 'The trading competition', () => <>
    <p>Entering is up to you. If you do, your browser shows the scorer which trades are yours, so it can add up your volume. It doesn't learn your deposits, your withdrawals or your balance.</p>
    <p>The <a href="/contest">leaderboard</a> shows the name you picked and a rounded volume. The 1.7x boost comes from a proof that you've held 1,000,000 SORI for 6 hours. That proof does show the scorer the piece of SORI you hold.</p></>],
  ['agent', 'The agent', () => <>
    <p>The agent is locked while we rebuild it. This is how it works when it's on.</p>
    <p>You can move some ETH into a pocket and let an auto-trader work it. Its key can buy and sell. The proof itself stops it from withdrawing or sending your money anywhere.</p>
    <p>It isn't an AI yet. Today it follows rules you set, like buying a dip, and it runs while the tab is open.</p></>],
  ['owner', 'What we can and can\'t do', c => <>
    <p>The owner can pause new deposits and trades, change the vault limit up to the fixed cap, set a fee of at most 1%, and set how many riders a ferry needs.{(c?.version ?? 1) >= 2 && ' The limit counts the ETH in the vault and what was paid for the coins in it. The owner can stop counting a coin that has become worthless, so nobody can block deposits by filling the vault with junk. That moves no money.'}</p>
    <p>The owner can't move funds, touch a balance or stop a withdrawal.</p>
    <p>If Sorien disappears, the vault keeps running on Robinhood Chain. The code is open, so anyone can run the site and its relayer, and your passkey still opens your balance.</p></>],
  ['contracts', 'Contracts', c => <>
    <p>Robinhood Chain, chain ID 4663.</p>
    {c ? <dl>{([['Vault', c.vault], ['Deposit gate', c.gate], ['Swap adapter', c.adapter], ['$SORI token', TOKEN.ca]] as const).map(([n, a]) => <div key={n}><dt>{n}</dt><dd><a href={SCAN + a} target="_blank" rel="noreferrer">{a}</a></dd></div>)}</dl> : <p>Loading addresses.</p>}
    <p>The source is at <a href="https://github.com/newjeudev2999/sorien" target="_blank" rel="noreferrer">github.com/newjeudev2999/sorien</a>. What we ship, day by day, is in the <a href="/changelog">changelog</a>.</p></>],
]

const APP_LINK = ALPHA ? '#app' : APP_URL
export default function Docs() {
  const [c, set] = useState<Contracts | undefined>(() => (globalThis as { __contracts?: Contracts }).__contracts)
  useEffect(() => { fetch('/config.json').then(r => r.json()).then(j => j.contracts && set(j.contracts)).catch(() => {}) }, [])
  const go = (id: string) => document.getElementById(`d-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  return <div className="docs">
    <header className="top"><a href={HOME_URL} className="brand" aria-label="Sorien home"><Seal s={34} /><Wordmark h={20} /></a>
      <nav><a href={HOME_URL}>Home</a><a href="/changelog">Changelog</a><a className="go small" href={APP_LINK}>Trade alpha</a></nav></header>
    <div className="docs-in">
      <aside><ul>{DOCS.map(([id, t]) => <li key={id}><button onClick={() => go(id)}>{t}</button></li>)}</ul></aside>
      <main><h1>Docs</h1>
        {DOCS.map(([id, t, body]) => <section key={id} id={`d-${id}`}><h2>{t}</h2>{body(c)}</section>)}
      </main>
    </div>
  </div>
}
