// The league's stored results, checked against the code that claims to have
// made them. Needs the wasm built first, like bot.test.js.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { PitSim, FIRST_LEAGUE_SEED } from '../league/engine.mjs';
import { alone, codeOf, roster, together } from '../league/play.mjs';
import { fingerprint, looksRight, publishedAt, readDraw, seedsFrom } from '../league/seeds.mjs';
import { compare } from '../league/stats.mjs';
import { buildTable, fromCsv, linesFor } from '../league/table.mjs';
import { compile, runBotTick } from '../web/js/bot.js';

const bots = roster();
const ids = bots.map((bot) => bot.id);
const codes = bots.map((bot) => bot.code);
const draw = readDraw();
const csv = readFileSync(new URL('../league/seasons.csv', import.meta.url), 'utf8');
const stored = JSON.parse(readFileSync(new URL('../web/league/results.json', import.meta.url), 'utf8'));

test('playing one league market again gives the stored lines, to the cent', () => {
  const [seed] = seedsFrom(draw, draw.seasons);
  const lines = linesFor(seed, ids, codes.map((code) => alone(seed, code)), together(seed, codes));
  assert.deepEqual(csv.split('\n').slice(1, 1 + lines.length), lines);
});

test('the table on the page is what the stored seasons add up to', () => {
  assert.deepEqual(stored, JSON.parse(JSON.stringify(buildTable(fromCsv(csv), ids, draw))));
});

test('the markets are the ones the public draw gives, and nobody practiced on them', () => {
  const seeds = seedsFrom(draw, draw.seasons);
  assert.ok(looksRight(draw), 'the random number is the hash of its signature');
  assert.equal(new Date(publishedAt(draw.round) * 1000).toISOString(), draw.published);
  assert.ok(new Date(draw.published) > new Date(draw.committed), 'the draw came after the commit');
  assert.equal(new Set(seeds).size, draw.seasons);
  assert.ok(seeds.every((seed) => seed >= FIRST_LEAGUE_SEED));
  const played = fromCsv(csv);
  for (const game of ['alone', 'together']) {
    for (const id of ids) assert.deepEqual(played[game][id].map((s) => s.seed), seeds);
  }
});

test('no bot changed since the draw', () => {
  assert.equal(fingerprint(bots), draw.bots);
});

test('a crowd of one is a season in the bot lab', () => {
  for (const id of ['skew', 'follow']) {
    const solo = alone(7, codeOf(id));
    const crowd = together(7, [codeOf(id)]);
    assert.equal(crowd.desks[0].pnl, solo.pnl);
    assert.equal(crowd.desks[0].volume, solo.volume);
    assert.equal(crowd.wary, solo.wary);
  }
});

test('nobody holds more than 60 lots or reaches for real randomness, even in a crowd', () => {
  for (const code of codes) assert.doesNotMatch(code, /Math\.random\(|Date|performance/);
  const sim = new PitSim(11);
  sim.set_bot_desks(codes.length);
  const desks = codes.map((code) => ({ fn: compile(code), state: {}, lag: { n: 0, buf: [] } }));
  for (let t = 0; t < 20_000; t++) {
    sim.step(1);
    const trades = sim.trades();
    desks.forEach((desk, i) => {
      sim.sit(i);
      assert.equal(runBotTick(sim, desk.fn, desk.state, trades, 0, desk.lag), null);
    });
    desks.forEach((_, i) => {
      sim.sit(i);
      const held = sim.bot_view()[6];
      assert.ok(Math.abs(held) <= 60, `${ids[i]} holds ${held} at tick ${t}`);
    });
  }
});

test('the bar calls real gaps real and leaves noise alone', () => {
  // Six bots with nothing between them, and one that is plainly better.
  let a = 1;
  const rand = () => (a = (a * 48271) % 2147483647) / 2147483647 - 0.5;
  const games = { alone: Array.from({ length: 6 }, () => Array.from({ length: 200 }, rand)) };
  games.alone.push(Array.from({ length: 200 }, () => rand() + 1));
  const { places, bar } = compare(games);
  assert.deepEqual(places.alone, [[2, 7], [2, 7], [2, 7], [2, 7], [2, 7], [2, 7], [1, 1]]);
  assert.ok(bar > 2.5 && bar < 3.5, `21 comparisons should need about 3 standard errors, not ${bar}`);
});
