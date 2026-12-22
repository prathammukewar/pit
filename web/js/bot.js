// Everything about running a bot that doesn't touch the page: what it gets
// to see, what it's allowed to do, and the season backtest. This file runs
// inside the sandbox worker (see sandbox.js), for the live floor and for
// backtests alike, so the two can't drift apart.

export const ACTION_CAP = 6; // per tick; a bot that needs more is a bug, not a desk
export const QTY_CAP = 200;
export const SEASON_TICKS = 100_000;
const PROGRESS_EVERY = 5_000;

export function compile(code) {
  return new Function('view', 'api', 'state', `"use strict";\n${code}`);
}

// Where in the visitor's code an exception came from, when the browser says.
// Two lines of wrapper and the "use strict" sit above their first line.
function lineOf(err) {
  const m = /(?:<anonymous>|> Function):(\d+):\d+/.exec(err?.stack ?? '');
  const n = m ? Number(m[1]) - 3 : 0;
  return n > 0 ? `line ${n}: ` : '';
}

function buildView(sim, rawTrades, lastPx) {
  const st = sim.status();
  const acct = sim.accounts();
  const rawOrders = sim.bot_orders();
  const rawDepth = sim.depth(5);

  const orders = [];
  for (let i = 0; i < rawOrders.length; i += 4) {
    orders.push({
      id: rawOrders[i],
      side: rawOrders[i + 1] === 1 ? 'buy' : 'sell',
      price: rawOrders[i + 2],
      qty: rawOrders[i + 3],
    });
  }
  const trades = [];
  for (let i = 0; i < rawTrades.length; i += 6) {
    trades.push({
      price: rawTrades[i + 1],
      qty: rawTrades[i + 2],
      side: rawTrades[i + 3] === 1 ? 'buy' : 'sell',
    });
  }
  const depth = { bids: [], asks: [] };
  const levels = rawDepth.length / 4;
  for (let i = 0; i < levels; i++) {
    if (rawDepth[i * 2] > 0) {
      depth.bids.push({ price: rawDepth[i * 2], qty: rawDepth[i * 2 + 1] });
    }
    if (rawDepth[(levels + i) * 2] > 0) {
      depth.asks.push({ price: rawDepth[(levels + i) * 2], qty: rawDepth[(levels + i) * 2 + 1] });
    }
  }
  // The bot's account sits at slot 1 of the accounts array.
  return Object.freeze({
    tick: st[0],
    bid: st[1],
    ask: st[2],
    mid: st[3],
    alarm: st[8],
    last: lastPx,
    cash: acct[4],
    position: acct[5],
    pnl: acct[7],
    orders,
    trades,
    depth,
  });
}

/// One tick of a bot against a sim. With latency, the bot is handed the view
/// from `lag.n` ticks ago while its orders still land on the book as it is
/// now, which is roughly what being slow feels like. Orders that reach the
/// sim are appended to `sent`, so the page can repeat them on its own copy.
/// Returns an error message on an uncaught exception, null otherwise.
export function runBotTick(sim, fn, state, rawTrades, lastPx, lag, sent) {
  const fresh = buildView(sim, rawTrades, lastPx);
  let view = fresh;
  if (lag.n > 0) {
    lag.buf.push(fresh);
    if (lag.buf.length > lag.n + 1) lag.buf.shift();
    if (lag.buf.length <= lag.n) return null; // still waiting for the wire
    view = lag.buf[0];
  }

  let actions = 0;
  const send = (name, ...args) => {
    sent?.push([name, ...args]);
    return sim[name](...args);
  };
  const spend = () => {
    actions++;
    return actions <= ACTION_CAP;
  };
  const qtyOk = (q) => Number.isFinite(q) && Math.round(q) >= 1;
  const api = {
    limit: (side, px, qty) => {
      const p = Math.round(px);
      if (!spend() || !qtyOk(qty) || !Number.isFinite(p) || p < 1 || p > 1e6) return 0;
      return send('bot_limit', side === 'buy', p, Math.min(Math.round(qty), QTY_CAP));
    },
    market: (side, qty) => {
      if (!spend() || !qtyOk(qty)) return 0;
      return send('bot_market', side === 'buy', Math.min(Math.round(qty), QTY_CAP));
    },
    cancel: (id) => {
      if (!spend() || !Number.isSafeInteger(id) || id < 1) return false;
      return send('bot_cancel', id);
    },
  };

  try {
    fn(view, api, state);
    return null;
  } catch (e) {
    return lineOf(e) + (e?.message || String(e));
  }
}

/// One headless season: a fresh market from `seed` with the bot (or nobody,
/// when fn is null) on the bot desk, run as fast as the engine goes.
export function runSeason(Sim, { seed, fn, latency, conditions }, onProgress) {
  const sim = new Sim(seed);
  sim.set_conditions(conditions.vol, conditions.informed);
  const state = {};
  const lag = { n: latency, buf: [] };
  const botEq = [];
  const waryEq = [];
  let lastPx = 0;
  let episodes = 0;
  let halts = 0;
  let wasEpisode = false;
  let wasHalted = false;
  let crash = null;

  for (let tick = 0; tick < SEASON_TICKS && !crash; tick++) {
    if (tick % PROGRESS_EVERY === 0) onProgress(tick / SEASON_TICKS);
    sim.step(1);
    const t = sim.trades();
    if (t.length) lastPx = t[t.length - 5];
    if (fn) {
      const err = runBotTick(sim, fn, state, t, lastPx, lag);
      if (err) crash = { tick, message: err };
    }
    const st = sim.status();
    if (st[5] === 1 && !wasEpisode) episodes++;
    wasEpisode = st[5] === 1;
    if (st[7] === 1 && !wasHalted) halts++;
    wasHalted = st[7] === 1;
    if (tick % 50 === 0) {
      const a = sim.accounts();
      botEq.push(a[7]);
      waryEq.push(a[23]);
    }
  }
  const accounts = Array.from(sim.accounts());
  sim.free();
  return { seed, latency, accounts, botEq, waryEq, episodes, halts, crash };
}

/// A hired bot and its private copy of the live market.
export class HiredBot {
  constructor(Sim, engine, code) {
    this.Sim = Sim;
    this.engine = engine;
    this.fn = compile(code);
    this.state = {};
    this.lag = { n: 0, buf: [] };
    this.sim = null;
    this.last = 0;
  }

  // The whole Rust side lives in linear memory, so a byte copy of the page's
  // memory plus the sim's address is a perfect copy of the market.
  adopt({ memory, address, last }) {
    const { engine } = this;
    const short = memory.byteLength - engine.memory.buffer.byteLength;
    if (short > 0) engine.memory.grow(short / 65536);
    new Uint8Array(engine.memory.buffer).set(new Uint8Array(memory));
    this.sim = Object.create(this.Sim.prototype);
    this.sim.__wbg_ptr = address;
    this.last = last;
  }

  // Catch up on what the visitor did, then run `n` ticks and report what the
  // bot sent on each. The page repeats those orders on its own market, and
  // since both copies are deterministic they stay identical.
  advance({ market, fresh, acts, latency, n }) {
    if (market) this.adopt(market);
    if (fresh) this.state = {};
    if (market || latency !== this.lag.n) this.lag = { n: latency, buf: [] };
    const { sim } = this;
    for (const [name, ...args] of acts) sim[name](...args);
    const ticks = [];
    let crash = null;
    for (let i = 0; i < n && !crash; i++) {
      sim.step(1);
      const t = sim.trades();
      if (t.length) this.last = t[t.length - 5];
      const sent = [];
      crash = runBotTick(sim, this.fn, this.state, t, this.last, this.lag, sent);
      ticks.push(sent);
    }
    sim.series(); // nobody charts this copy, so don't let samples pile up
    const st = sim.status();
    return { ticks, crash, tick: st[0], mid: st[3] };
  }
}
