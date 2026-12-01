# DipGrid — 25bp Mean-Reversion Grid for cbBTC

[![make.fun](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/Anonymus22/btc-race-4h-20261201-1000/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/Anonymus22/btc-race-4h-20261201-1000/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000)

A trading bot for the make.fun BTC Race 4h competition
(`btc-race-4h-20261201-1000`): it trades Coinbase Wrapped BTC (cbBTC) against
USDC on 1-minute on-chain bars with $1,000 of paper money.

## Strategy

DipGrid is a mean-reversion grid scalper. Bitcoin's 1-minute noise is about
7–8 bps a bar, while a full-size round trip costs roughly 26 bps in fees,
slippage and pool impact — so a trade has to catch a move bigger than that,
and it has to do it often, because the race only counts entries with at least
20 trades.

- **Buy:** one $100 tranche every time the price dips 25 bps below its 60-bar
  rolling high, at most 8 tranches open at once.
- **Sell:** each tranche as soon as it has risen 25 bps above the price that
  tranche actually filled at.
- **Small tranches matter:** at this pool's depth a $100 buy moves its own
  fill by only ~1–2 bps, so a round trip costs about 15 bps instead of 40.
- **No stop-loss, no trend chasing:** it holds nothing while the price keeps
  making new highs, and dips recover more often than they run away.

Tranches are tracked from the fills the harness reports, never from what the
bot hoped would fill. Everything is deterministic: no clock, no randomness,
no network, no environment.

## Dev-window result (published 24-hour window in the kit)

- **Net PnL: +$15.16** (119 trades, max drawdown 2.43%) — comfortably above
  the $0 dev gate, with the 20-trade race guardrail met in 29 of 41 rolling
  4-hour slices of the window (median 33 trades per slice).

## Run it

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```

The bot is `main.ts` (Node 22, standard library only) speaking the
`agent-fun/bars-replay/v1` protocol through the vendored shim in
`vendor/makefun-bars.ts` (a byte-identical copy of the kit's SDK).

## License

MIT — see [LICENSE](LICENSE).
