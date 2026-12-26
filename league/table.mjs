// Seasons on disk, and the table worked out from them. league/seasons.csv has
// one line per bot, per seed, per game, so every number on the page can be
// recomputed by somebody who doesn't trust this file.

import { compare, gapTo, mean, stderr } from './stats.mjs';

export const GAMES = ['alone', 'together'];
const COLUMNS = 'seed,game,bot,pnl_cents,lots_traded,worst_drawdown_cents,average_position,most_held';
const HOUSE = 'mm-wary';

const row = (seed, game, bot, r) =>
  [seed, game, bot, r.pnl, r.volume, r.drawdown, r.held.toFixed(2), r.most].join(',');

/// The lines for one seed. mm-wary comes along for scale: alone means nobody
/// on the bot desk, which is what "do nothing" gives it.
export function linesFor(seed, ids, solos, crowd) {
  const wary = (pnl) => ({ pnl, volume: '', drawdown: '', held: 0, most: '' });
  return [
    ...ids.map((id, i) => row(seed, 'alone', id, solos[i])),
    row(seed, 'alone', HOUSE, wary(solos[ids.indexOf('nothing')].wary)),
    ...ids.map((id, i) => row(seed, 'together', id, crowd.desks[i])),
    row(seed, 'together', HOUSE, wary(crowd.wary)),
  ].map((line) => line.replace(/,,0\.00,$/, ',,,'));
}

export const toCsv = (lines) => `${[COLUMNS, ...lines].join('\n')}\n`;

export function fromCsv(text) {
  const [head, ...lines] = text.trimEnd().split('\n');
  if (head !== COLUMNS) throw new Error('seasons.csv has different columns than this code expects');
  const seasons = { alone: {}, together: {} };
  for (const line of lines) {
    const [seed, game, bot, pnl, volume, drawdown, held, most] = line.split(',');
    (seasons[game][bot] ??= []).push({
      seed: Number(seed),
      pnl: Number(pnl),
      volume: Number(volume),
      drawdown: Number(drawdown),
      held: Number(held),
      most: Number(most),
    });
  }
  return seasons;
}

const round = (x, places = 2) => Number(x.toFixed(places));

export function buildTable(seasons, ids, draw) {
  const pick = (game, bot, key) => seasons[game][bot].map((s) => s[key]);
  const pnl = Object.fromEntries(GAMES.map((g) => [g, ids.map((id) => pick(g, id, 'pnl').map((c) => c / 100))]));
  const { bar, beats, places } = compare(pnl);

  const bots = ids.map((id, i) => {
    const out = { id };
    for (const game of GAMES) {
      const mine = pnl[game][i];
      const m = mean(mine);
      const best = pnl[game].map(mean).reduce((top, x, j, all) => (x > all[top] ? j : top), 0);
      const { gap, give } = gapTo(mine, pnl[game][best], bar);
      const lots = mean(pick(game, id, 'volume'));
      out[game] = {
        place: places[game][i],
        pnl: round(m),
        give: round(1.96 * stderr(mine)),
        behind: i === best ? null : [round(-gap), round(give)],
        sd: round(stderr(mine) * Math.sqrt(mine.length)),
        drawdown: round(mean(pick(game, id, 'drawdown')) / 100),
        held: round(mean(pick(game, id, 'held')), 1),
        lots: Math.round(lots),
        perLot: lots > 0 ? round((100 * m) / lots) : null, // cents
        losing: round(mine.filter((x) => x < 0).length / mine.length, 3),
      };
    }
    return out;
  });

  // Pairs where one bot clearly wins alone and the other clearly wins together.
  const flips = [];
  ids.forEach((a, i) =>
    ids.forEach((b, j) => {
      if (beats.alone[i].has(j) && beats.together[j].has(i)) flips.push([a, b]);
    }),
  );

  const house = Object.fromEntries(
    GAMES.map((g) => {
      const x = pick(g, HOUSE, 'pnl').map((c) => c / 100);
      return [g, { pnl: round(mean(x)), give: round(1.96 * stderr(x)) }];
    }),
  );
  return {
    seasons: seasons.alone[ids[0]].length,
    bar: round(bar, 3),
    draw: { round: draw.round, chain: draw.chain, published: draw.published, commit: draw.commit },
    // One season per bot that a visitor can rerun in the lab and compare.
    check: {
      seed: seasons.alone[ids[0]][0].seed,
      pnl: Object.fromEntries(ids.map((id) => [id, seasons.alone[id][0].pnl / 100])),
    },
    house,
    flips,
    bots,
  };
}
