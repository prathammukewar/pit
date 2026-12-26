// Turns seasons into a table. Every bot plays the same seeds, so bots are
// compared by their difference on each seed, and most of the luck cancels.
//
// With fourteen bots there are 91 pairs in each game, and at the usual 95%
// about nine of those 182 comparisons would look real by accident. So one
// bootstrap sets a single bar for all of them at once: resample the seeds, find
// the most extreme t statistic among all the pairs, and take the level that
// extreme stays under 95% of the time. A place in the table is then a range:
// one more than the number of bots that clearly beat you, down to the number
// left once you take out the ones you clearly beat. That construction is theorem
// 3.1 of Mogstad, Romano, Shaikh and Wilhelm, "Inference for Ranks" (Review of
// Economic Studies, 2024).

const RESAMPLES = 4000;
const CONFIDENCE = 0.95;

function generator(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function stderr(xs) {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1) / xs.length);
}

const minus = (a, b) => Float64Array.from(a, (x, i) => x - b[i]);

/// The bar every comparison has to clear, in standard errors. `diffs` holds one
/// list of per-seed differences for each comparison being made.
export function commonBar(diffs, resamples = RESAMPLES) {
  const n = diffs[0].length;
  const centered = diffs.map((d) => {
    const m = mean(d);
    return d.map((x) => x - m);
  });
  const rand = generator(20261226);
  const pick = new Uint32Array(n);
  const extremes = new Float64Array(resamples);
  for (let r = 0; r < resamples; r++) {
    for (let i = 0; i < n; i++) pick[i] = Math.floor(rand() * n);
    let worst = 0;
    for (const d of centered) {
      let sum = 0;
      let squares = 0;
      for (let i = 0; i < n; i++) {
        const x = d[pick[i]];
        sum += x;
        squares += x * x;
      }
      const m = sum / n;
      const se = Math.sqrt((squares / n - m * m) / (n - 1));
      if (se > 0) worst = Math.max(worst, Math.abs(m) / se);
    }
    extremes[r] = worst;
  }
  extremes.sort();
  return extremes[Math.ceil(CONFIDENCE * resamples) - 1];
}

/// games: { alone: [[pnl per seed] per bot], together: [...] }
export function compare(games) {
  const names = Object.keys(games);
  const pairs = [];
  for (const game of names) {
    const pnl = games[game];
    for (let a = 0; a < pnl.length; a++) {
      for (let b = a + 1; b < pnl.length; b++) pairs.push({ game, a, b, diff: minus(pnl[a], pnl[b]) });
    }
  }
  const bar = commonBar(pairs.map((p) => p.diff));
  const beats = Object.fromEntries(names.map((game) => [game, games[game].map(() => new Set())]));
  for (const { game, a, b, diff } of pairs) {
    const gap = mean(diff);
    if (Math.abs(gap) <= bar * stderr(diff)) continue;
    if (gap > 0) beats[game][a].add(b);
    else beats[game][b].add(a);
  }
  const places = Object.fromEntries(
    names.map((game) => [
      game,
      games[game].map((_, i) => {
        const better = beats[game].filter((s) => s.has(i)).length;
        return [better + 1, games[game].length - beats[game][i].size];
      }),
    ]),
  );
  return { bar, beats, places };
}

export function gapTo(pnl, leader, bar) {
  const diff = minus(pnl, leader);
  return { gap: mean(diff), give: bar * stderr(diff) };
}
