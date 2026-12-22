import { initSync, PitSim } from '../pkg/pit_wasm.js';
import { compile, HiredBot, runSeason } from './bot.js';

// The inside of the sandbox. The page never runs a visitor's code; it hands
// it to this worker. sandbox.js joins this file, bot.js, and the wasm glue
// into one script on the way in, because nothing in here is allowed to fetch.

let engine = null;
let hired = null;

const jobs = {
  season({ seed, code, latency, conditions }, progress) {
    const fn = code === null ? null : compile(code);
    return runSeason(PitSim, { seed, fn, latency, conditions }, progress);
  },
  hire({ code }) {
    hired = new HiredBot(PitSim, engine, code);
    return true;
  },
  advance(msg) {
    return hired.advance(msg);
  },
};

self.onmessage = ({ data }) => {
  self.onmessage = null;
  engine = initSync({ module: data.wasm });
  const port = data.port;
  port.onmessage = ({ data: msg }) => {
    try {
      const result = jobs[msg.kind](msg, (p) => port.postMessage({ id: msg.id, progress: p }));
      port.postMessage({ id: msg.id, result });
    } catch (e) {
      port.postMessage({ id: msg.id, error: e?.message || String(e) });
    }
  };
  port.postMessage({ id: 0, result: 'ready' });
};
