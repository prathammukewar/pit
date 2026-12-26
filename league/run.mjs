// Plays the whole league from scratch and writes league/seasons.csv and the
// table the page shows. `npm run league` builds the engine and then runs this.

import { writeFileSync } from 'node:fs';

import { roster } from './play.mjs';
import { pool } from './pool.mjs';
import { fingerprint, readDraw, seedsFrom } from './seeds.mjs';
import { buildTable, fromCsv, linesFor, toCsv } from './table.mjs';

const bots = roster();
const ids = bots.map((bot) => bot.id);
const draw = readDraw();
if (!draw) {
  console.error('there is no draw yet. commit the bots, then: npm run draw');
  process.exit(1);
}
if (draw.bots !== fingerprint(bots)) {
  console.error('a bot changed after the draw, so these seeds no longer count. commit it, then: npm run draw');
  process.exit(1);
}

const seeds = seedsFrom(draw, draw.seasons);
const codes = bots.map((bot) => bot.code);
const jobs = seeds.flatMap((seed) => [...codes.map((code) => ({ seed, code })), { seed, codes }]);
const started = Date.now();
const results = await pool(jobs, (done, all) => {
  if (done % 500 && done !== all) return;
  const secs = (Date.now() - started) / 1000;
  console.log(`${done} of ${all} seasons, about ${Math.ceil(((all - done) * secs) / done / 60)} min left`);
});

const per = codes.length + 1;
const lines = seeds.flatMap((seed, i) => {
  const mine = results.slice(i * per, (i + 1) * per);
  return linesFor(seed, ids, mine.slice(0, -1), mine.at(-1));
});
const csv = toCsv(lines);
const table = buildTable(fromCsv(csv), ids, draw);
writeFileSync(new URL('./seasons.csv', import.meta.url), csv);
writeFileSync(new URL('../web/league/results.json', import.meta.url), `${JSON.stringify(table, null, 1)}\n`);

for (const game of ['alone', 'together']) {
  console.log(`\n${game}, ${seeds.length} seasons each`);
  const order = [...table.bots].sort((a, b) => b[game].pnl - a[game].pnl);
  for (const { id, [game]: r } of order) {
    const place = r.place[0] === r.place[1] ? `${r.place[0]}` : r.place.join('-');
    console.log(
      `${place.padStart(6)}  ${id.padEnd(20)} ${r.pnl.toFixed(2).padStart(8)} +/- ${r.give.toFixed(2).padEnd(6)}` +
        ` drawdown ${r.drawdown.toFixed(0).padStart(4)}  holds ${r.held.toFixed(0).padStart(3)}` +
        `  ${(r.perLot ?? 0).toFixed(2).padStart(6)} c/lot  loses ${(100 * r.losing).toFixed(0).padStart(3)}%`,
    );
  }
}
console.log(`\nbar ${table.bar} standard errors, ${table.flips.length} pairs swap places between the games`);
