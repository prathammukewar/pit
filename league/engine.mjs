// Loads the same wasm the page uses, so a season here and a season in the bot
// lab are the same season.

import { existsSync, readFileSync } from 'node:fs';

const wasm = new URL('../web/pkg/pit_wasm_bg.wasm', import.meta.url);
if (!existsSync(wasm)) {
  console.error('build the engine first: npm run build');
  process.exit(1);
}

export const { PitSim, initSync } = await import('../web/pkg/pit_wasm.js');
initSync({ module: readFileSync(wasm) });

// The league draws its seeds from 10,000 up. Everything below that is for
// practice: tuning, measuring, and arguing.
export const FIRST_LEAGUE_SEED = 10_000;
