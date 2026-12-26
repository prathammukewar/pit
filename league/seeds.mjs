// Which markets the league is played on. The code is public and a seed decides
// everything, so a list of seeds picked by hand would prove nothing. They come
// from a public random number that didn't exist yet when the bots were
// committed: a round of drand, which a group of independent servers publishes
// every three seconds and nobody can predict.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

import { FIRST_LEAGUE_SEED } from './engine.mjs';

const LAST_SEED = 99_999_999; // the biggest one the page's seed box takes
export const SEASONS = 500;

const sha256 = (data) => createHash('sha256').update(data).digest();

export const DRAND = {
  chain: '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971', // "quicknet"
  genesis: 1692803367,
  period: 3,
  relays: ['https://api.drand.sh', 'https://drand.cloudflare.com'],
};

export const roundAt = (unix) => Math.floor((unix - DRAND.genesis) / DRAND.period) + 1;
export const publishedAt = (round) => DRAND.genesis + (round - 1) * DRAND.period;

/// One hash over every bot's code. It goes into the seeds too, so changing a
/// bot after the draw moves it to different markets instead of letting it
/// study the ones we already know.
export const fingerprint = (bots) =>
  sha256(bots.map((bot) => `${bot.id}\n${bot.code}`).join('\n')).toString('hex');

export function seedsFrom({ randomness, bots }, count = SEASONS) {
  const seeds = new Set();
  for (let i = 0; seeds.size < count; i++) {
    const n = sha256(`${randomness}:${bots}:${i}`).readUIntBE(0, 6);
    seeds.add(FIRST_LEAGUE_SEED + (n % (LAST_SEED - FIRST_LEAGUE_SEED + 1)));
  }
  return [...seeds];
}

/// drand's random number is the hash of its signature, so at least that half
/// can be checked with nothing installed.
export const looksRight = ({ randomness, signature }) =>
  sha256(Buffer.from(signature, 'hex')).toString('hex') === randomness;

const file = new URL('./draw.json', import.meta.url);
export const DRAW_FILE = file;
export const readDraw = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
