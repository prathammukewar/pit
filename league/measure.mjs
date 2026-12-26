// The two closed-form quoters need to know how the market behaves: how fast
// the mid wanders (sigma), and how often somebody trades through a quote
// sitting some distance from it (A and k, where the rate is A * exp(-k * d)).
// This measures all three on practice seeds.
//
//   node league/measure.mjs

import { PitSim } from './engine.mjs';

const SEEDS = Array.from({ length: 12 }, (_, i) => 101 + i);
const TICKS = 100_000;
const LAGS = [1, 10, 100, 1000];
const DISTANCES = [1, 2, 3, 4, 5, 6];

const spread = LAGS.map(() => ({ sum: 0, n: 0 }));
const reached = DISTANCES.map(() => 0);
let sides = 0;

for (const seed of SEEDS) {
  const sim = new PitSim(seed);
  const mids = [];
  for (let t = 0; t < TICKS; t++) {
    const before = sim.status()[3];
    sim.step(1);
    const trades = sim.trades();
    // How far from the mid the furthest print on each side was. A quote
    // closer than that would have been hit.
    let up = 0;
    let down = 0;
    for (let i = 0; i < trades.length; i += 6) {
      const away = trades[i + 1] - before;
      if (trades[i + 3] === 1) up = Math.max(up, away);
      else down = Math.max(down, -away);
    }
    DISTANCES.forEach((d, i) => (reached[i] += (up >= d) + (down >= d)));
    sides += 2;
    mids.push(sim.status()[3]);
  }
  LAGS.forEach((lag, i) => {
    for (let t = lag; t < TICKS; t += lag) {
      spread[i].sum += (mids[t] - mids[t - lag]) ** 2;
      spread[i].n++;
    }
  });
  sim.free();
}

console.log('variance of the mid per tick, measured over different gaps');
LAGS.forEach((lag, i) => console.log(`  ${String(lag).padStart(5)} ticks  ${(spread[i].sum / spread[i].n / lag).toFixed(4)}`));

const rate = reached.map((r) => r / sides);
console.log('chance per tick that somebody trades this far from the mid');
DISTANCES.forEach((d, i) => console.log(`  ${d} ticks  ${rate[i].toFixed(5)}`));

// A straight line through the logs.
const y = rate.map(Math.log);
const mx = DISTANCES.reduce((a, b) => a + b) / DISTANCES.length;
const my = y.reduce((a, b) => a + b) / y.length;
const k = -DISTANCES.reduce((s, d, i) => s + (d - mx) * (y[i] - my), 0) / DISTANCES.reduce((s, d) => s + (d - mx) ** 2, 0);
console.log(`fit: A = ${Math.exp(my + k * mx).toFixed(3)}, k = ${k.toFixed(3)}`);
