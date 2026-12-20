# Sorien

https://sorien.xyz

The post-quantum private trading terminal on Robinhood Chain. ETH goes into a shared vault, and you or your agent trade launchpad coins from inside it.

**Unaudited. Read this first.** The proofs use hashes only. There is no elliptic curve in them and no trusted setup, so the BN254 warning of 6 December 2026 doesn't apply to them. But the proof system was written for Sorien and no cryptographer has reviewed it. A mistake in it could let someone empty the vault. The vault is capped, and `HARD_CAP` can never be raised. Nobody should put in more than they can lose.

## How it works

1. **In.** Each deposit uses a one-time address. ETH sent there can only become your private balance or go back to your refund wallet. Deposits come in fixed sizes: 0.005, 0.02 and 0.05 ETH.
2. **Trade.** The vault swaps in the coin's own launchpad pool on Uniswap v4. The chain shows the vault trading, not who asked. The relayer sends the transaction and takes its gas from the trade.
3. **Agent.** A pocket has two keys. The agent key can trade. The proof itself refuses to withdraw or send with it.
4. **Out.** The ferry sends equal withdrawals together, once enough people are on board. You can also leave alone, at once.

| Public | Private |
|---|---|
| Deposits: the wallet that paid and the size | Who made a trade |
| Trades: the coin and the size | Balances |
| Withdrawals: the wallet and the size | Private sends: who and how much |

The relayer sees your IP address and can match it to the trades and withdrawals you send it. It keeps no request logs. Privacy depends on how many people use the vault. With a handful, it is weak.

## What the owner can do

Pause deposits and trades, change the cap up to `HARD_CAP`, set the fee up to 1%, and set how many people a ferry needs. The owner cannot move funds or stop a withdrawal.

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
- Wallet signatures, Robinhood Chain itself, the bridge, and notes sent to other people still rely on ordinary curves. Don't call Sorien quantum proof.
- A proof is 87 KB. A trade uses about 4.6M gas, most of it paying for that data. Real cost on Robinhood Chain is untested.
- The ferry checks riders in one by one before it leaves. Check-in shows the size of each withdrawal, not where it goes.
- Deposit screening only checks the wallet that paid directly, against the list you give it.
- The agent runs in the browser tab.
- A ferry ticket is remembered only on the device that boarded.
- Only launchpad coins paired with ETH can be traded. Coins that live in other pools need a route set by the owner.
- Prices, charts and trade history come from GeckoTerminal and the chain's explorer. If they are down, the lists stop moving but the vault still works.
