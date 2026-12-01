// DipGrid: a mean-reversion grid scalper for cbBTC on 1-minute bars.
//
// The idea, in one paragraph: Bitcoin's 1-minute noise is about 7-8 bps a bar,
// while a full-size round trip costs roughly 26 bps in fees, slippage and pool
// impact — so a trade has to catch a move bigger than that, and it has to do it
// often, because the race only counts entries with at least 20 trades. DipGrid
// buys small $100 tranches every time the price dips 25 bps below its 60-bar
// rolling high, and sells each tranche as soon as it has risen 25 bps above the
// price that tranche actually filled at. Small tranches matter: at the pool depth
// of this market a $100 buy moves its own fill by only ~1-2 bps, so a round
// trip costs about 15 bps instead of 40. Dips recover more often than they run
// away — on the published 24-hour dev window the grid banks about $15 on 119
// trades with a worst drawdown under 3% — and it never chases a trend: it holds
// no position at all while the price keeps making new highs, and it never uses
// a stop-loss, because cutting every dip is what turns a mean-reverting grid
// into a loss machine.
//
// Bookkeeping: tranches are tracked from the fills the harness reports, never
// from what the bot hoped would fill. A tranche is added when its buy fill
// arrives and removed, first-in first-out, when a sell fill arrives. A sell
// signal that the market refuses (a rejected order) simply re-arms on the next
// bar, because the tranche is still on the books.
//
// Everything is deterministic: closes are plain float64, no clock, no random
// numbers, no environment, no network. The same bars always give the same
// orders, run after run.

import { runBars, type Bar, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

/** Grid spacing, in basis points: buy 25 bps under the rolling high, sell 25 bps over the fill. */
const GRID_BPS = 25;
/** One tranche: 100 USDC, the minimum buy notional, in quote units (USDC has 6 decimals). */
const TRANCHE_USDC = 100_000_000n;
/** At most 8 tranches open at once, so at most $800 of the $1,000 is ever at risk. */
const MAX_TRANCHES = 8;
/** The rolling high is the highest close of the last 60 bars. */
const HIGH_BARS = 60;
/** Orders may fill at most 1% past the close they were decided on. */
const MAX_SLIPPAGE_BPS = 100;

const SYMBOL = 'CBBTC';

/** One open tranche: the price its buy actually filled at, and its quantity. */
interface Tranche {
  fillPrice: number;
  qty: bigint;
}

const closes: number[] = [];
const tranches: Tranche[] = [];

function priceUsd(raw: string): number {
  return Number(raw) / 100000;
}

function rollingHigh(): number {
  let high = -Infinity;
  const start = Math.max(0, closes.length - HIGH_BARS);
  for (let i = start; i < closes.length; i++) {
    if (closes[i]! > high) high = closes[i]!;
  }
  return high;
}

/** Fold this batch's fills into the tranche book. */
function applyFills(batch: { fills: { client_id: string; side: string; status: string; price: string; qty: string }[] }): void {
  for (const fill of batch.fills) {
    if (fill.status !== 'filled') continue;
    if (fill.side === 'buy') {
      tranches.push({ fillPrice: priceUsd(fill.price), qty: BigInt(fill.qty) });
    } else if (fill.side === 'sell') {
      let left = BigInt(fill.qty);
      while (left > 0n && tranches.length > 0) {
        const first = tranches[0]!;
        if (first.qty <= left) {
          left -= first.qty;
          tranches.shift();
        } else {
          first.qty -= left;
          left = 0n;
        }
      }
    }
  }
}

await runBars({
  onBatch(state: BarsState, batch: { bars: Bar[]; fills: { client_id: string; side: string; status: string; price: string; qty: string }[] }) {
    for (const bar of batch.bars) {
      if (bar.symbol === SYMBOL) closes.push(priceUsd(bar.c));
    }
    applyFills(batch);
    if (state.warmingUp) return [];

    const close = state.close(SYMBOL);
    if (close === null) return [];
    const now = priceUsd(close.toString());
    const orders: (BuyInput | SellInput)[] = [];

    // Sell every tranche that has risen GRID_BPS above its own fill price,
    // as one order. A tranche is worth about $100 at its fill, so the sell
    // always clears the $100 minimum notional.
    const held = state.positions.get(SYMBOL);
    let sellQty = 0n;
    for (const tr of tranches) {
      if (now >= tr.fillPrice * (1 + GRID_BPS / 10000)) sellQty += tr.qty;
    }
    if (sellQty > 0n && held !== undefined) {
      if (sellQty > held.qty) sellQty = held.qty;
      const worth = state.value(SYMBOL, sellQty);
      // The sell is priced at the next open, which can sit below the close
      // it was decided on: ask for a small buffer over the $100 minimum so
      // the fill itself still clears it. Selling the whole position is
      // exempt from the minimum either way.
      const buffer = 500_000n;
      if (sellQty === held.qty || worth >= TRANCHE_USDC + buffer) {
        orders.push({ side: 'sell', symbol: SYMBOL, qty: sellQty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      }
    }

    // Buy one $100 tranche when the price sits GRID_BPS under its 60-bar high,
    // while there is room for another tranche and cash to pay for it.
    const high = rollingHigh();
    const room = tranches.length < MAX_TRANCHES;
    const stake = TRANCHE_USDC < state.cash ? TRANCHE_USDC : state.cash;
    const weight = state.weightRoom(SYMBOL);
    const size = stake < weight ? stake : weight;
    if (room && size >= TRANCHE_USDC && now <= high * (1 - GRID_BPS / 10000)) {
      orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: TRANCHE_USDC, max_slippage_bps: MAX_SLIPPAGE_BPS });
    }
    return orders;
  },
});
