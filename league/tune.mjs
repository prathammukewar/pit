// Picks each bot's constants, playing alone, on practice seeds the league never
// uses. The rule is the same for every bot: up to nine settings a round, on the
// same markets, and another round for as long as the best one sits at the edge
// of what's been tried.
//
//   node league/tune.mjs          prints every setting and marks the best
//   node league/tune.mjs --write  also writes the winners into the bots

import { writeFileSync } from 'node:fs';

import { roster } from './play.mjs';
import { pool } from './pool.mjs';

const SEEDS = Array.from({ length: 40 }, (_, i) => 201 + i);

// Round one looks around. Round two looks closer to where round one was best,
// or further out when the best was at the edge. Round three is for the four
// that were still at an edge.
//
// Fixed spread stops at 5 ticks from the mid. Its p&l keeps creeping up as it
// backs away ($40 a season at 20 ticks), but out there it only trades in a
// crash, and that isn't quoting any more.
const ROUNDS = [
  {
    fixed: { HALF: [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5] },
    skew: { HALF: [0.5, 1, 2], SKEW: [0.03, 0.06, 0.12] },
    'avellaneda-stoikov': { GAMMA: [0.002, 0.005, 0.01, 0.02, 0.04, 0.08, 0.16, 0.32, 0.64] },
    glft: { GAMMA: [0.01, 0.03, 0.06, 0.12, 0.25, 0.5, 1, 2, 4] },
    'step-in-front': { GAP: [3, 4, 5] },
    'micro-price': { HALF: [0.5, 1, 2], SKEW: [0.03, 0.06, 0.12] },
    momentum: { LOOKBACK: [50, 100, 200], ENTER: [4, 6, 9] },
    'mean-reversion': { WINDOW: [50, 200, 1000], ENTER: [2, 4, 8] },
    'order-flow': { SPEED: [0.015, 0.03, 0.06], ENTER: [1.5, 2.5, 4] },
    follow: { ENTER: [0.6, 0.8, 0.95], EXIT: [0.1, 0.3, 0.5] },
    brake: { HALF: [0.5, 1, 2], SKEW: [0.05], PULL: [0.2, 0.5, 0.85] },
  },
  {
    fixed: { HALF: [2.75, 3.25, 3.75, 4.25, 4.5, 4.75] },
    skew: { HALF: [0.8, 1, 1.2], SKEW: [0.1, 0.15, 0.2] },
    'avellaneda-stoikov': { GAMMA: [0.025, 0.03, 0.035, 0.045, 0.05, 0.055, 0.06, 0.065, 0.07] },
    glft: { GAMMA: [0.6, 0.7, 0.8, 0.9, 1.1, 1.2, 1.4, 1.6, 1.8] },
    'step-in-front': { GAP: [6, 7, 8, 9, 10] },
    'micro-price': { HALF: [0.5, 0.7, 0.9], SKEW: [0.09, 0.15, 0.2] },
    momentum: { LOOKBACK: [200, 300, 450], ENTER: [2, 3, 5] },
    'mean-reversion': { WINDOW: [15, 30, 50], ENTER: [10, 14, 20] },
    'order-flow': { SPEED: [0.008, 0.012, 0.02], ENTER: [2, 3, 3.5] },
    follow: { ENTER: [0.9, 0.97, 0.985], EXIT: [0.02, 0.05, 0.1] },
    brake: { HALF: [1], SKEW: [0.08, 0.12, 0.16], PULL: [0.35, 0.5, 0.65] },
  },
  {
    'mean-reversion': { WINDOW: [75, 150, 300], ENTER: [20, 30, 45] },
    'order-flow': { SPEED: [0.003, 0.005, 0.008], ENTER: [1, 1.5, 2.2] },
    follow: { ENTER: [0.85, 0.9, 0.93], EXIT: [0, 0.005, 0.01] },
    brake: { HALF: [1], SKEW: [0.01, 0.02, 0.035], PULL: [0.35, 0.5, 0.65] },
  },
];

const settings = (knobs) =>
  Object.entries(knobs).reduce(
    (sets, [name, values]) => sets.flatMap((set) => values.map((v) => ({ ...set, [name]: v }))),
    [{}],
  );

function dial(code, setting) {
  for (const [name, value] of Object.entries(setting)) {
    const line = new RegExp(`^const ${name} = [\\d.]+;`, 'm');
    if (!line.test(code)) throw new Error(`no ${name} to turn`);
    code = code.replace(line, `const ${name} = ${value};`);
  }
  return code;
}

const only = Number(process.argv.find((a) => /^[123]$/.test(a)) ?? 0); // for playing one round again
const rounds = only ? [ROUNDS[only - 1]] : ROUNDS;
const tries = roster()
  .filter((bot) => ROUNDS[0][bot.id])
  .flatMap((bot) => rounds.flatMap((grid) => (grid[bot.id] ? settings(grid[bot.id]) : [])).map((setting) => ({ bot, setting, code: dial(bot.code, setting) })));
const runs = await pool(tries.flatMap(({ code }) => SEEDS.map((seed) => ({ seed, code }))));

const best = {};
tries.forEach((t, i) => {
  const pnls = runs.slice(i * SEEDS.length, (i + 1) * SEEDS.length).map((r) => r.pnl / 100);
  t.mean = pnls.reduce((a, b) => a + b) / pnls.length;
  t.se = Math.sqrt(pnls.reduce((s, p) => s + (p - t.mean) ** 2, 0) / (pnls.length - 1) / pnls.length);
  if (!best[t.bot.id] || t.mean > best[t.bot.id].mean) best[t.bot.id] = t;
});
for (const t of tries) {
  const knobs = Object.entries(t.setting).map(([k, v]) => `${k} ${v}`).join(', ');
  const star = best[t.bot.id] === t ? ' <' : '';
  console.log(`${t.bot.id.padEnd(20)} ${knobs.padEnd(26)} ${t.mean.toFixed(2).padStart(9)} +/- ${t.se.toFixed(2)}${star}`);
}

if (process.argv.includes('--write')) {
  for (const t of Object.values(best)) {
    writeFileSync(new URL(`../web/league/bots/${t.bot.id}.js`, import.meta.url), t.code);
  }
  console.log('wrote the winners into web/league/bots');
}
