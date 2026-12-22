// Needs the wasm built first:
//   wasm-pack build wasm --target web --release --out-dir ../web/pkg --no-typescript

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

import { ACTION_CAP, HiredBot, QTY_CAP, runSeason, compile } from '../web/js/bot.js';
import { Clock } from '../web/js/clock.js';
import { bundle } from '../web/js/sandbox.js';

const bytes = readFileSync(new URL('../web/pkg/pit_wasm_bg.wasm', import.meta.url));
// The query string makes Node load the glue twice, so these are two separate
// engines, the way the page and the sandbox are.
const page = await import('../web/pkg/pit_wasm.js?page');
const box = await import('../web/pkg/pit_wasm.js?sandbox');
const pageEngine = page.initSync({ module: bytes });
const boxEngine = box.initSync({ module: bytes });

const BUSY = `
  state.n = (state.n ?? 0) + 1;
  for (const o of view.orders) if (o.price !== view.bid && o.price !== view.ask) api.cancel(o.id);
  if (state.n % 3 === 0) api.limit('buy', view.bid, 4);
  if (state.n % 5 === 0) api.limit('sell', view.ask, 4);
  if (state.n % 11 === 0) api.market(view.position > 0 ? 'sell' : 'buy', 7);
`;

function copyOf(sim, last) {
  return { memory: pageEngine.memory.buffer.slice(0), address: sim.__wbg_ptr, last };
}

test('the live market and the copy in the sandbox never drift apart', () => {
  const live = new page.PitSim(7);
  live.step(2_000);
  live.trades();
  const bot = new HiredBot(box.PitSim, boxEngine, BUSY);
  const acts = [];
  const did = (name, ...args) => {
    live[name](...args);
    acts.push([name, ...args]);
  };
  let sent = 0;
  for (let round = 0; round < 4_000; round++) {
    // Somebody else is clicking around at the same time.
    if (round % 40 === 7) did('user_market', round % 80 === 7, 25);
    if (round % 40 === 21) did('user_limit', true, live.status()[1], 10);
    if (round === 900) did('set_conditions', 2, 4);
    const n = 1 + (round % 4);
    const reply = bot.advance({
      market: round === 0 ? copyOf(live, 0) : undefined,
      fresh: round === 0,
      acts: acts.splice(0),
      latency: 0,
      n,
    });
    assert.equal(reply.crash, null);
    for (const orders of reply.ticks) {
      live.step(1);
      live.trades();
      for (const [name, ...args] of orders) live[name](...args);
      sent += orders.length;
    }
    assert.deepEqual([...live.status()], [...bot.sim.status()], `round ${round}`);
  }
  assert.deepEqual([...live.accounts()], [...bot.sim.accounts()]);
  assert.ok(sent > 1_000, 'the bot actually traded');
});

test('a crash says which line', () => {
  const live = new page.PitSim(3);
  const bot = new HiredBot(box.PitSim, boxEngine, 'const a = 1;\n\nnope(a);');
  const reply = bot.advance({ market: copyOf(live, 0), fresh: true, acts: [], latency: 0, n: 5 });
  assert.match(reply.crash, /^line 3: nope is not defined/);
  assert.equal(reply.ticks.length, 1);
});

test('the caps hold however hard a bot pushes', () => {
  const live = new page.PitSim(3);
  live.step(500);
  const code = `for (let i = 0; i < 50; i++) api.limit('buy', 10, 1e9); api.limit('buy', NaN, 5);`;
  const bot = new HiredBot(box.PitSim, boxEngine, code);
  const { ticks } = bot.advance({ market: copyOf(live, 0), fresh: true, acts: [], latency: 0, n: 1 });
  assert.equal(ticks[0].length, ACTION_CAP);
  assert.ok(ticks[0].every(([, , , qty]) => qty === QTY_CAP));
});

test('latency means acting on an old view', () => {
  const live = new page.PitSim(3);
  live.step(500);
  const bot = new HiredBot(box.PitSim, boxEngine, `api.limit('buy', view.tick, 1);`);
  const { ticks } = bot.advance({ market: copyOf(live, 0), fresh: true, acts: [], latency: 5, n: 8 });
  assert.deepEqual(ticks.map((t) => t.length), [0, 0, 0, 0, 0, 1, 1, 1]);
  assert.equal(ticks[5][0][2], 501); // sent on tick 506, priced off tick 501
});

test('a season is repeatable, and nobody on the desk means nothing traded', () => {
  const run = (fn) =>
    runSeason(box.PitSim, { seed: 7, fn, latency: 0, conditions: { vol: 1, informed: 1 } }, () => {});
  const [a, b, alone] = [run(compile(BUSY)), run(compile(BUSY)), run(null)];
  assert.deepEqual(a.accounts, b.accounts);
  assert.equal(alone.accounts[6], 0);
  assert.equal(a.episodes, alone.episodes, 'the bot must not change the news');
});

test('the script the sandbox gets runs as a plain worker, and a bot cannot name the engine', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');
  const script = bundle(
    read('../web/pkg/pit_wasm.js'),
    read('../web/js/bot.js'),
    read('../web/js/bot-worker.js'),
  );
  const replies = [];
  const port = { postMessage: (msg) => replies.push(msg) };
  const self = {};
  runInContext(script, createContext({ self, TextDecoder }));
  self.onmessage({ data: { wasm: bytes, port } });
  assert.equal(replies.pop().result, 'ready');

  const ask = (code) => {
    port.onmessage({ data: { kind: 'season', id: 1, seed: 7, code, latency: 0, conditions: { vol: 1, informed: 1 } } });
    return replies.pop();
  };
  const spy = ask('throw new Error([typeof PitSim, typeof hired, typeof engine, typeof jobs, typeof wasm].join())');
  assert.match(spy.result.crash.message, /undefined,undefined,undefined,undefined,undefined/);
  const honest = ask(BUSY);
  assert.equal(honest.result.crash, null);
  assert.ok(honest.result.accounts[6] > 0);
});

test('the clock keeps time at any frame rate', () => {
  for (const hz of [30, 60, 120, 144]) {
    const clock = new Clock();
    let ticks = 0;
    for (let i = 0; i <= hz * 10; i++) ticks += clock.due(1 + (i * 1000) / hz, 120);
    assert.ok(Math.abs(ticks - 1200) <= 1, `${hz} Hz gave ${ticks}`);
  }
  const clock = new Clock();
  clock.due(1, 60);
  assert.equal(clock.due(3_600_000, 60), 6, 'an hour in a hidden tab is not an hour of ticks');
});
