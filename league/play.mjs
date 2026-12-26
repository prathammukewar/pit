// The two games. Alone: one bot, the three house desks, and the crowd, which
// is exactly "run a season" in the bot lab. Together: every bot in one market.

import { readFileSync } from 'node:fs';

import { compile, runBotTick, runSeason, SEASON_TICKS } from '../web/js/bot.js';
import { ROSTER } from '../web/league/roster.js';
import { PitSim } from './engine.mjs';

const SAMPLE = 50; // ticks between looks at p&l and position
const BOT_DESK = 4; // where the bot's four numbers start in accounts()
const WARY_PNL = 23;

export const codeOf = (id) => readFileSync(new URL(`../web/league/bots/${id}.js`, import.meta.url), 'utf8');
export const roster = () => ROSTER.map((bot) => ({ ...bot, code: codeOf(bot.id) }));

function drawdown(series) {
  let peak = 0;
  let worst = 0;
  for (const v of series) {
    peak = Math.max(peak, v);
    worst = Math.max(worst, peak - v);
  }
  return worst;
}

// What we keep from a season. Money is in ticks, a hundredth of a dollar.
function summary(pnl, volume, equity, positions) {
  return {
    pnl,
    volume,
    drawdown: drawdown(equity),
    held: positions.reduce((s, p) => s + Math.abs(p), 0) / positions.length,
    most: positions.reduce((m, p) => Math.max(m, Math.abs(p)), 0),
  };
}

export function alone(seed, code) {
  const r = runSeason(
    PitSim,
    { seed, fn: compile(code), latency: 0, conditions: { vol: 1, informed: 1 } },
    () => {},
  );
  if (r.crash) throw new Error(`crashed at tick ${r.crash.tick} on seed ${seed}: ${r.crash.message}`);
  const [, , volume, pnl] = r.accounts.slice(BOT_DESK);
  return { ...summary(pnl, volume, r.botEq, r.botPos), wary: r.accounts[WARY_PNL], halts: r.halts };
}

// A small generator (mulberry32) for the order the bots act in. It has nothing
// to do with the market's own randomness, so the news stays the same as when
// they play alone.
function shuffler(seed) {
  let a = seed ^ 0x9e3779b9;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return (list) => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };
}

/// Every bot on one floor. They act one at a time, in a fresh random order
/// each tick, and each sees the book the way the one before left it.
export function together(seed, codes) {
  const sim = new PitSim(seed);
  sim.set_bot_desks(codes.length);
  const bots = codes.map((code) => ({
    fn: compile(code),
    state: {},
    lag: { n: 0, buf: [] },
    equity: [],
    positions: [],
  }));
  const order = bots.map((_, i) => i);
  const shuffle = shuffler(seed);
  let last = 0;

  for (let tick = 0; tick < SEASON_TICKS; tick++) {
    sim.step(1);
    const trades = sim.trades();
    if (trades.length) last = trades[trades.length - 5];
    for (const i of shuffle(order)) {
      sim.sit(i);
      const crash = runBotTick(sim, bots[i].fn, bots[i].state, trades, last, bots[i].lag);
      if (crash) throw new Error(`bot ${i} crashed at tick ${tick} on seed ${seed}: ${crash}`);
    }
    if (tick % SAMPLE === 0) {
      bots.forEach((bot, i) => {
        sim.sit(i);
        const a = sim.accounts();
        bot.equity.push(a[BOT_DESK + 3]);
        bot.positions.push(a[BOT_DESK + 1]);
      });
      sim.series(); // nobody is charting this
    }
  }

  const desks = bots.map((bot, i) => {
    sim.sit(i);
    const [, , volume, pnl] = sim.accounts().slice(BOT_DESK);
    return summary(pnl, volume, bot.equity, bot.positions);
  });
  const wary = sim.accounts()[WARY_PNL];
  const [, halts] = sim.events();
  sim.free();
  return { desks, wary, halts };
}
