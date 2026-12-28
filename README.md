# Sorien

https://sorien.xyz

The post-quantum private trading terminal on Robinhood Chain. ETH goes into a shared vault, and you trade Pons coins from inside it. The docs are at https://sorien.xyz/docs and what we ship, day by day, is at https://sorien.xyz/changelog. The only official Telegram is https://t.me/Sorienportal.

**Unaudited. Read this first.** The proofs use hashes only. There is no elliptic curve in them and no trusted setup, so the BN254 warning of 6 December 2026 doesn't apply to them. But the proof system was written for Sorien and no cryptographer has reviewed it. A mistake in it could let someone empty the vault. The vault is capped at 20 ETH (`HARD_CAP`), which can never be raised, and only a quarter of it, or 1.5 ETH if that's more, can leave in any hour. Nobody should put in more than they can lose.

## Quantum resistant where it counts

- **Proofs** use hashes only, with no elliptic curve for a quantum computer to break.
- **Private notes** sent to other people are locked with both X25519 and ML-KEM-768, NIST's post-quantum standard. Both have to be broken to read one.

## How it works

1. **In.** Each deposit uses a one-time address. ETH sent there can only become your private balance or go back to your refund wallet. Deposits come in fixed sizes: 0.005, 0.02, 0.05, 0.1, 0.2, 0.3, 0.4 and 0.5 ETH.
2. **Trade.** You pay in ETH and get ETH back. The vault trades along the route your browser picked, through Uniswap v4 pools, Uniswap v3 pools and the Pons launch curve. That covers every Pons coin, whether it's paired with ETH, a stock or a dollar, or is still on its curve. The chain shows the vault trading, not who asked. The relayer sends the transaction and takes its gas from the trade.
3. **Agent.** A pocket has two keys. The agent key can trade. The proof itself refuses to withdraw or send with it. The agent is locked in the app while we rebuild it.
4. **Out.** The ferry sends equal withdrawals together, once three people are on board. You can also leave alone, at once.

| Public | Private |
|---|---|
| Deposits: the wallet that paid and the size | Who made a trade |
| Trades: the coin and the size | Balances |
| Withdrawals: the wallet and the size | Private sends: who and how much |

The relayer sees your IP address and can match it to the trades and withdrawals you send it. It keeps no request logs. Privacy depends on how many people use the vault. With a handful, it is weak.

## In the app

- **Several accounts.** One passkey holds up to 10, each with its own balance and orders. Nothing on chain ties them together.
- **Quiet orders.** A trade cut into 4, 8 or 16 uneven pieces, sent at random times.
- **Exit plans.** Price targets and a stop loss.
- **Trading competition.** People who enter show the scorer which trades are theirs, and never their deposits, withdrawals or balance. The leaderboard shows a name and a rounded volume.

Quiet orders and exit plans run in the browser, so the tab has to stay open.

## What the owner can do

Pause deposits and trades, change the cap up to `HARD_CAP`, set the fee up to 1%, set how many people a ferry needs, and stop counting a worthless coin towards the cap. The owner cannot move funds or stop a withdrawal.

## Run it

```
cd contracts && npm ci && forge build && forge test
cd ../app && npm ci && cd .. && ln -sfn app/node_modules node_modules
node_modules/.bin/tsx e2e/run.ts                          # everything, with real proofs
cd app && npm run build && cd .. && node_modules/.bin/tsx e2e/demo.ts   # the site on a local chain, http://127.0.0.1:4173
```

## Go live

1. Add the GitHub secret `DEPLOYER_PRIVATE_KEY`. Use a new wallet with a little ETH on Robinhood Chain. It owns the settings.
2. Run **Check** by hand with a live launchpad coin. It trades through the real pool manager on a copy of Robinhood Chain.
3. Import the repo into Vercel with the default settings. The relayer runs there too, under `/api`. Add an Upstash Redis store to the project, and add `RELAYER_PRIVATE_KEY`, a different new wallet with a little ETH.
4. Run **Deploy**. It saves the contract addresses in the repo and Vercel rebuilds.
5. Use **Change settings** to raise the limit, pause, or change how many people a ferry needs.

`BLOCKED_WALLETS` and `FERRY_MINUTES` are optional. To run the relayer on your own server, use `relayer/Dockerfile` and put its URL in `app/public/config.json`.

The ferry leaves when it's due and someone has the site open, or at the daily check.

## Known gaps

- No outside review yet.
- The proof system is our own. See `stark/README.md` for exactly what it claims.
- Wallet signatures, Robinhood Chain itself, the bridge, the vault's owner key and the deposit refund keys still use ordinary curves, like everything on an EVM chain.
- A proof is 87 KB. A trade uses about 4.9M gas in our tests, most of it paying for that data. The app shows the network fee before you confirm.
- The ferry checks riders in one by one before it leaves. Check-in shows the size of each withdrawal, not where it goes.
- Deposit screening only checks the wallet that paid directly, against the list you give it.
- The agent runs in the browser tab.
- A ferry ticket is remembered only on the device that boarded.
- Only Pons coins can be traded. Other tokens on Robinhood Chain aren't listed.
- On phones you can deposit, trade, withdraw, send and join the competition. Quiet orders, exit plans and the agent still have to be started on a computer, because they need the page to stay open.
- The first vault, at `0xCC8cDe5692e5aB4F24153C14F195895a3e62b150`, is replaced. People can still withdraw from it.
- Prices, charts and trade history come from GeckoTerminal and the chain's explorer. If they are down, the lists stop moving but the vault still works.
