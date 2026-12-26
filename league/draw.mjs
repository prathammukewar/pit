// Draws the league's markets. Commit the bots first, then:
//
//   npm run draw
//
// The round is fixed by the commit's own timestamp (the first one at least two
// minutes later), so running this again can't fish for a kinder one.

import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

import { roster } from './play.mjs';
import { DRAND, DRAW_FILE, fingerprint, looksRight, publishedAt, roundAt, SEASONS } from './seeds.mjs';

const DELAY = 120; // seconds between the commit and the round
const FROZEN = ['engine', 'sim', 'wasm', 'web/js/bot.js', 'web/league/bots', 'web/league/roster.js', 'league/*.mjs'];

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const root = git('rev-parse', '--show-toplevel');
process.chdir(root);
if (git('status', '--porcelain', '--', ...FROZEN)) {
  console.error('commit the bots and the league code first. the draw only counts for what is already committed.');
  process.exit(1);
}

const [commit, stamp] = git('log', '-1', '--format=%H %ct').split(' ');
const round = roundAt(Number(stamp) + DELAY) + 1;
const wait = publishedAt(round) + 5 - Date.now() / 1000;
if (wait > 0) {
  console.log(`round ${round} comes out in ${Math.ceil(wait)} seconds`);
  await sleep(wait * 1000);
}

const answers = await Promise.all(
  DRAND.relays.map(async (relay) => {
    const res = await fetch(`${relay}/${DRAND.chain}/public/${round}`);
    if (!res.ok) throw new Error(`${relay} answered ${res.status}`);
    return res.json();
  }),
);
const [{ randomness, signature }] = answers;
if (answers.some((a) => a.randomness !== randomness || a.round !== round) || !looksRight(answers[0])) {
  throw new Error('the relays disagree about this round');
}

const draw = {
  commit,
  committed: new Date(Number(stamp) * 1000).toISOString(),
  bots: fingerprint(roster()),
  chain: DRAND.chain,
  round,
  published: new Date(publishedAt(round) * 1000).toISOString(),
  randomness,
  signature,
  seasons: SEASONS,
};
writeFileSync(DRAW_FILE, `${JSON.stringify(draw, null, 2)}\n`);
console.log(`drew round ${round} for commit ${commit.slice(0, 7)}. now run: npm run league`);
