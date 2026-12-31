// The bot lab: visitors write a strategy in the page, and it trades on the
// same book as everyone else through its own desk. This file is the editor,
// the buttons, and the reports. The code itself runs in sandbox.js.

import { ACTION_CAP, QTY_CAP, SEASON_TICKS } from './bot.js';
import { money } from './fmt.js';
import { Runner, runAll } from './sandbox.js';

const $ = (id) => document.getElementById(id);

export const PRESETS = {
  template: `// your bot runs once per simulation tick.
//
// view: { tick, bid, ask, mid, last, position, cash, pnl,
//         orders: [{id, side, price, qty}],   your open orders
//         trades: [{price, qty, side}],       prints from this tick
//         alarm,      0 to 1: how sure the detector is that somebody
//                     knows something. it only reads the tape
//         depth: { bids: [{price, qty}], asks: [...] } }  top 5 levels
// api:  { limit(side, price, qty), market(side, qty), cancel(id) }
//       side is 'buy' or 'sell', prices are integer ticks (cents)
// state: an object that survives between ticks, yours to use
//
// caps: ${ACTION_CAP} actions per tick, ${QTY_CAP} lots per order.
// an exception fires the bot. orders sent during a trading halt are
// rejected (they return 0). the latency dial makes your view stale
// by that many ticks; the rust desks all run at zero.
// "run a season" backtests this exact code. "share bot" makes a link.
// a bot can't reach the page, your files, or the internet.

// example: do nothing, profitably
`,

  'join the touch': `// quote both sides at the touch, size 5.
// simple, honest, and it will get picked off eventually. watch and learn.
const size = 5;
let haveBid = false;
let haveAsk = false;
for (const o of view.orders) {
  const stale = (o.side === 'buy' && o.price !== view.bid) ||
                (o.side === 'sell' && o.price !== view.ask);
  if (stale) { api.cancel(o.id); continue; }
  if (o.side === 'buy') haveBid = true;
  else haveAsk = true;
}
if (!haveBid && view.bid) api.limit('buy', view.bid, size);
if (!haveAsk && view.ask) api.limit('sell', view.ask, size);
`,

  'skew clone': `// a tiny mm-skew: lean your quotes against your inventory
// so a position never builds up. try changing skew and half.
const size = 5;
const half = 2;
const skew = 0.1;
const center = view.mid - view.position * skew;
const bid = Math.floor(center - half);
const ask = Math.ceil(center + half);
let haveBid = false;
let haveAsk = false;
for (const o of view.orders) {
  const want = o.side === 'buy' ? bid : ask;
  if (o.price !== want) { api.cancel(o.id); continue; }
  if (o.side === 'buy') haveBid = true;
  else haveAsk = true;
}
if (!haveBid && bid > 0) api.limit('buy', bid, size);
if (!haveAsk) api.limit('sell', ask, size);
`,

  momentum: `// read the tape: when the flow runs one-sided, go with it,
// and flatten when it goes quiet. this bot pays the spread on every
// trade, so it has to be right about direction to come out ahead.
state.flow = (state.flow ?? 0) * 0.97;
for (const t of view.trades) {
  state.flow += t.side === 'buy' ? t.qty : -t.qty;
}
if (state.flow > 12 && view.position < 60) api.market('buy', 5);
else if (state.flow < -12 && view.position > -60) api.market('sell', 5);
else if (Math.abs(state.flow) < 2 && view.position !== 0) {
  const back = Math.min(Math.abs(view.position), 5);
  api.market(view.position > 0 ? 'sell' : 'buy', back);
}
`,
};

// Bot code travels in the URL as base64url, after the seed and a pipe.
function encodeCode(code) {
  return btoa(unescape(encodeURIComponent(code)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

function decodeCode(text) {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  return decodeURIComponent(escape(atob(b64)));
}

// How long a bot may go quiet before it counts as stuck, in milliseconds.
const LIVE_PATIENCE = 2_000;
const SEASON_PATIENCE = 10_000;

const ORDERS = ['bot_limit', 'bot_market', 'bot_cancel'];

export class BotLab {
  // hooks: { market(), notify(text) }, where market() is a copy of the live
  // market for the sandbox to start from.
  constructor(hooks) {
    this.hooks = hooks;
    this.runner = null;
    this.running = false;
    this.synced = false;
    this.fresh = true;
    this.acts = [];

    let saved = null;
    try {
      saved = localStorage.getItem('pit-bot-code');
    } catch {
      // no storage, no saved bot
    }
    const editor = $('bot-code');
    editor.value = saved || PRESETS.template;

    // A bot that arrived by link wins over the saved one, but it doesn't
    // overwrite it unless the visitor starts editing.
    const linked = location.hash.slice(1).split('|')[1];
    if (linked) {
      try {
        editor.value = decodeCode(linked);
        this.status("a bot arrived with this link. it can't reach your files or the internet, but read it before you hire it.", 'ok');
      } catch {
        this.status('the link carried a bot, but it did not decode', 'err');
      }
    }

    let timer = 0;
    editor.addEventListener('input', () => {
      // Once it's edited it isn't the preset any more, and the menu saying so
      // means the original can be picked again.
      const preset = $('bot-preset');
      if (editor.value !== PRESETS[preset.value]) preset.value = '';
      clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          localStorage.setItem('pit-bot-code', editor.value);
        } catch {
          // fine, it just won't survive a reload
        }
      }, 400);
    });

    $('bot-preset').addEventListener('change', () => {
      const text = PRESETS[$('bot-preset').value];
      if (!text) return;
      this.write(text);
      this.status('preset loaded, hit hire when ready');
    });
    $('bot-run').addEventListener('click', () => {
      if (this.running) this.fire('fired. the desk is dark.');
      else this.hire();
    });
    $('bot-share').addEventListener('click', () => {
      const seed = location.hash.slice(1).split('|')[0] || '';
      const hash = `#${seed}|${encodeCode(editor.value)}`;
      navigator.clipboard.writeText(`${location.origin}${location.pathname}${hash}`).then(
        () => hooks.notify('bot link copied. whoever opens it gets your exact code and seed.'),
        () => {
          history.replaceState(null, '', hash);
          hooks.notify('the clipboard is blocked, so the link is in your address bar instead.');
        },
      );
    });
  }

  /// Replace the code in the editor. It's typed in rather than assigned, so
  /// undo brings back what was there.
  write(text) {
    const editor = $('bot-code');
    editor.focus();
    editor.select();
    if (!document.execCommand('insertText', false, text)) editor.value = text;
    editor.setSelectionRange(0, 0);
    editor.scrollTop = 0;
  }

  latency() {
    return Number($('bot-latency').value);
  }

  status(text, cls = '') {
    const el = $('bot-status');
    el.textContent = text;
    el.className = cls;
  }

  async hire() {
    const button = $('bot-run');
    button.disabled = true;
    try {
      const runner = await Runner.start();
      try {
        await runner.call('hire', { code: $('bot-code').value }, { patience: LIVE_PATIENCE });
      } catch (e) {
        runner.stop();
        this.status(`won't compile: ${e.message}`, 'err');
        return;
      }
      this.runner = runner;
      this.running = true;
      this.synced = false;
      this.fresh = true;
      button.textContent = 'fire bot';
      const lag = this.latency();
      this.status(lag ? `on the floor, ${lag} ticks behind the market` : 'on the floor', 'ok');
      this.hooks.notify('your bot is on the floor. watch its row in the desks table.');
    } catch (e) {
      this.status(`${e.message}. bots need a browser from the last few years.`, 'err');
    } finally {
      button.disabled = false;
    }
  }

  fire(message, cls) {
    this.running = false;
    this.runner?.stop();
    this.runner = null;
    $('bot-run').textContent = 'hire bot';
    if (message) this.status(message, cls);
    this.hooks.fired();
  }

  // The bot's copy of the market is out of date and has to be taken again.
  // A new market also means a new bot: its orders and position are gone, so
  // its memory goes too.
  desync(newMarket) {
    this.synced = false;
    this.acts.length = 0;
    if (newMarket) this.fresh = true;
  }

  /// The visitor did something to the live market; the bot's copy needs to
  /// hear about it before the next tick.
  saw(name, args) {
    if (this.running && this.synced) this.acts.push([name, ...args]);
  }

  /// What the bot wants to do on each of the next `n` ticks. Resolves to a
  /// list of order lists, or null if the bot just lost its job.
  async plan(n) {
    const msg = { n, latency: this.latency(), acts: this.acts.splice(0), fresh: this.fresh };
    const transfer = [];
    if (!this.synced) {
      msg.market = this.hooks.market();
      transfer.push(msg.market.memory);
      this.synced = true;
    }
    this.fresh = false;
    const runner = this.runner;
    let reply;
    try {
      reply = await runner.call('advance', msg, { patience: LIVE_PATIENCE, transfer });
    } catch (e) {
      if (runner === this.runner) {
        this.fire(`fired: ${e.message}`, 'err');
        this.hooks.notify('your bot stopped answering and was escorted out');
      }
      return null;
    }
    if (runner !== this.runner) return null;
    return { ticks: checkOrders(reply.ticks, n), crash: reply.crash, tick: reply.tick, mid: reply.mid };
  }

  crashed(why) {
    this.fire(`crashed and got fired: ${why}`, 'err');
    this.hooks.notify('your bot threw an exception and was escorted out');
  }
}

// The sandbox is on the other side of a trust boundary, so its answers are
// checked like any other input before they touch the live market.
function checkOrders(ticks, n) {
  const num = (v) => Number.isSafeInteger(v) && v >= 0;
  const ok = (o) =>
    Array.isArray(o) &&
    ORDERS.includes(o[0]) &&
    o.slice(1).every((v) => typeof v === 'boolean' || num(v));
  return Array.from({ length: n }, (_, i) => {
    const sent = Array.isArray(ticks?.[i]) ? ticks[i] : [];
    return sent.filter(ok).slice(0, ACTION_CAP);
  });
}

// ---- the backtester -------------------------------------------------------

const LADDER = [0, 2, 5, 10, 25];
const SWEEP = 8;

function drawdown(series) {
  let peak = -Infinity;
  let worst = 0;
  for (const v of series) {
    peak = Math.max(peak, v);
    worst = Math.max(worst, peak - v);
  }
  return worst;
}

// Mean over standard deviation of the per-sample p&l changes, scaled to the
// season. Not a real Sharpe (no risk-free rate, sim time), hence the "-ish".
function sharpeIsh(series) {
  if (series.length < 3) return 0;
  const d = [];
  for (let i = 1; i < series.length; i++) d.push(series[i] - series[i - 1]);
  const mean = d.reduce((a, b) => a + b, 0) / d.length;
  const variance = d.reduce((a, b) => a + (b - mean) ** 2, 0) / d.length;
  const sd = Math.sqrt(variance);
  return sd > 0 ? (mean / sd) * Math.sqrt(d.length) : 0;
}

export class Season {
  constructor(getSeed, getConditions, getLatency) {
    this.getSeed = getSeed;
    this.getConditions = getConditions;
    this.getLatency = getLatency;
    this.busy = false;
    $('bot-season').addEventListener('click', () => this.single());
    $('bot-ladder').addEventListener('click', () => this.ladder());
    $('bot-sweep').addEventListener('click', () => this.sweep());
  }

  setBusy(busy) {
    this.busy = busy;
    for (const id of ['bot-season', 'bot-ladder', 'bot-sweep']) $(id).disabled = busy;
  }

  // Runs the jobs with the busy flag held and the button showing progress.
  async run(button, jobs, report) {
    if (this.busy) return;
    this.setBusy(true);
    const label = button.textContent;
    $('season-report').hidden = true;
    const code = $('bot-code').value;
    const conditions = this.getConditions();
    const started = performance.now();
    try {
      const runs = await runAll(
        jobs.map((job) => ({ code, conditions, latency: this.getLatency(), ...job })),
        SEASON_PATIENCE,
        (p) => (button.textContent = `simulating... ${Math.round(p * 100)}%`),
      );
      report(runs, (performance.now() - started) / 1000);
    } catch (e) {
      const p = para(`the season never finished: ${e.message}`);
      p.className = 'err';
      this.open().append(p);
    } finally {
      button.textContent = label;
      this.setBusy(false);
    }
  }

  single() {
    const seed = this.getSeed();
    // The second run is the same market with nobody on the bot desk.
    const jobs = [{ seed }, { seed, code: null, latency: 0 }];
    this.run($('bot-season'), jobs, ([mine, alone], secs) => this.reportSingle(mine, alone, secs));
  }

  ladder() {
    const seed = this.getSeed();
    const jobs = LADDER.map((latency) => ({ seed, latency }));
    this.run($('bot-ladder'), jobs, (runs, secs) => this.reportLadder(runs, secs));
  }

  sweep() {
    const base = this.getSeed();
    const jobs = Array.from({ length: SWEEP }, (_, i) => ({
      seed: (base + i * 7919) % 100_000_000 || 1,
    }));
    this.run($('bot-sweep'), jobs, (runs, secs) => this.reportSweep(runs, secs));
  }

  botLink(seed) {
    return `${location.origin}${location.pathname}#${seed}|${encodeCode($('bot-code').value)}`;
  }

  open() {
    const report = $('season-report');
    report.hidden = false;
    report.replaceChildren();
    return report;
  }

  crashed(report, r) {
    const p = document.createElement('p');
    p.className = 'err';
    p.textContent = `your bot crashed at tick ${r.crash.tick} on seed ${r.seed}: ${r.crash.message}. run abandoned.`;
    report.append(p);
  }

  reportSingle(r, alone, elapsed) {
    const report = this.open();
    if (r.crash) return this.crashed(report, r);

    const a = r.accounts;
    const lagNote = r.latency ? `, your bot ${r.latency} ticks behind` : '';
    report.append(
      para(
        `season on seed ${r.seed}: ${SEASON_TICKS.toLocaleString('en-US')} ticks in ` +
          `${elapsed.toFixed(1)}s (with a counterfactual run), ${r.episodes} informed ` +
          `episodes, ${r.halts} halts${lagNote}.`,
      ),
    );

    const desks = [
      ['your bot', 1],
      ['informed', 2],
      ['mm-fixed', 3],
      ['mm-skew', 4],
      ['mm-wary', 5],
      ['noise crowd', 6],
    ];
    const rows = desks.map(([name, i]) => {
      const vol = a[i * 4 + 2];
      const pnl = a[i * 4 + 3];
      return [name, vol.toLocaleString('en-US'), money(pnl), vol > 0 ? `${(pnl / vol).toFixed(2)}t` : '-', pnl];
    });
    report.append(table(['desk', 'volume', 'p&l', 'p&l per lot'], rows));

    const botFinal = a[7];
    const waryFinal = a[23];
    const waryAlone = alone.accounts[23];
    const delta = waryFinal - waryAlone;
    const verdict = para(
      botFinal > waryFinal
        ? `your bot beat mm-wary by ${money(botFinal - waryFinal)}.`
        : `mm-wary wins by ${money(waryFinal - botFinal)}. the floor remembers.`,
    );
    verdict.className = botFinal > waryFinal ? 'up' : '';
    const stats = para(
      `max drawdown ${money(drawdown(r.botEq))}, sharpe-ish ${sharpeIsh(r.botEq).toFixed(1)}. ` +
        `without you on the floor, mm-wary would have made ${money(waryAlone)}; your presence ` +
        `${delta >= 0 ? `added ${money(delta)} to that` : `took ${money(-delta)} from that`}.`,
    );
    const canvas = document.createElement('canvas');
    canvas.className = 'season-curve';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'equity curves: your bot in amber, mm-wary in green');
    report.append(canvas, verdict, stats);
    drawEquity(canvas, r.botEq, r.waryEq);

    const text = [
      `${resultHeader(r.seed)} · 100,000 ticks${r.latency ? ` · ${r.latency} ticks of lag` : ''}`,
      `your bot ${signed(botFinal)} · mm-wary ${signed(waryFinal)} · ${verdict.textContent}`,
      `drawdown ${money(drawdown(r.botEq))} · sharpe-ish ${sharpeIsh(r.botEq).toFixed(1)} · ${r.episodes} episodes, ${r.halts} halts`,
      this.botLink(r.seed),
    ].join('\n');
    report.append(copyButton(text));
  }

  reportLadder(runs, elapsed) {
    const report = this.open();
    const broken = runs.find((r) => r.crash);
    report.append(
      para(
        `latency ladder on seed ${runs[0].seed}: the same bot at ${LADDER.join(', ')} ticks ` +
          `of lag, ${runs.length} seasons in ${elapsed.toFixed(1)}s.`,
      ),
    );
    const rows = runs
      .filter((r) => !r.crash)
      .map((r) => {
        const bot = r.accounts[7];
        const wary = r.accounts[23];
        return [
          `${r.latency} ticks`,
          money(bot),
          money(bot - wary),
          money(drawdown(r.botEq)),
          sharpeIsh(r.botEq).toFixed(1),
          bot,
        ];
      });
    report.append(table(['latency', 'your p&l', 'vs mm-wary', 'drawdown', 'sharpe-ish'], rows));
    if (broken) this.crashed(report, broken);
    if (rows.length >= 2) {
      const first = rows[0][5];
      const slow = rows[rows.length - 1][5];
      report.append(
        para(
          `from ${rows[0][0]} to ${rows[rows.length - 1][0]} of lag, your p&l moved by ` +
            `${money(slow - first)}. that difference is what speed is worth to this strategy.`,
        ),
      );
    }
    const text = [
      `${resultHeader(runs[0].seed)} · latency ladder`,
      ...rows.map((row) => `lag ${row[0]}: ${signed(row[5])} (vs mm-wary ${row[2]})`),
      this.botLink(runs[0].seed),
    ].join('\n');
    report.append(copyButton(text));
  }

  reportSweep(runs, elapsed) {
    const report = this.open();
    const ok = runs.filter((r) => !r.crash);
    report.append(
      para(
        `seed sweep: the same bot across ${runs.length} seeds, ${elapsed.toFixed(1)}s total` +
          `${runs[0].latency ? `, ${runs[0].latency} ticks of lag` : ''}.`,
      ),
    );
    const rows = ok.map((r) => {
      const bot = r.accounts[7];
      const wary = r.accounts[23];
      return [String(r.seed), money(bot), money(wary), bot > wary ? 'you' : 'mm-wary', bot];
    });
    report.append(table(['seed', 'your p&l', 'mm-wary', 'winner'], rows));
    const crashed = runs.find((r) => r.crash);
    if (crashed) this.crashed(report, crashed);
    if (ok.length) {
      const pnls = ok.map((r) => r.accounts[7]);
      const wins = ok.filter((r) => r.accounts[7] > r.accounts[23]).length;
      const mean = pnls.reduce((x, y) => x + y, 0) / pnls.length;
      const summary = para(
        `you beat mm-wary in ${wins} of ${ok.length} seeds. mean ${money(mean)}, ` +
          `worst ${money(Math.min(...pnls))}, best ${money(Math.max(...pnls))}. ` +
          (wins === ok.length
            ? 'clean sweep. now try it with latency.'
            : wins === 0
              ? 'one seed can flatter anyone; eight do not.'
              : 'the spread between worst and best is the part to think about.'),
      );
      summary.className = wins > ok.length / 2 ? 'up' : '';
      report.append(summary);
      const text = [
        `${resultHeader(this.getSeed())} · seed sweep${runs[0].latency ? ` · ${runs[0].latency} ticks of lag` : ''}`,
        `beat mm-wary in ${wins} of ${ok.length} seeds · mean ${signed(mean)} · worst ${signed(Math.min(...pnls))} · best ${signed(Math.max(...pnls))}`,
        this.botLink(this.getSeed()),
      ].join('\n');
      report.append(copyButton(text));
    }
  }
}

function signed(v) {
  return v > 0 ? `+${money(v)}` : money(v);
}

function dailySeed() {
  const d = new Date();
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}

// The share loop: a report as plain text with a link that carries the bot
// and the seed, so a pasted result is also a reproducible one.
function resultHeader(seed) {
  const day = new Date().toISOString().slice(0, 10);
  return seed === dailySeed() ? `pit daily ${day} · seed ${seed}` : `pit season · seed ${seed}`;
}

function copyButton(text) {
  const b = document.createElement('button');
  b.textContent = 'copy result';
  b.dataset.tip = 'Copy this report as text, with a link that carries your bot and seed, for pasting anywhere.';
  let timer = 0;
  const say = (words, ms) => {
    b.textContent = words;
    clearTimeout(timer);
    timer = setTimeout(() => (b.textContent = 'copy result'), ms);
  };
  b.addEventListener('click', () => {
    navigator.clipboard.writeText(text).then(
      () => say('copied', 2500),
      () => say('copying is blocked here', 4000),
    );
  });
  return b;
}

function para(text) {
  const p = document.createElement('p');
  p.textContent = text;
  return p;
}

// Rows carry their cells as strings, plus a trailing number used to color
// the p&l cell (second column) up or down.
function table(headers, rows) {
  const t = document.createElement('table');
  t.className = 'desks';
  const tr = document.createElement('tr');
  for (const h of headers) {
    const th = document.createElement('th');
    th.textContent = h;
    tr.append(th);
  }
  t.append(tr);
  for (const row of rows) {
    const r = document.createElement('tr');
    const cells = row.slice(0, headers.length);
    const pnl = row[row.length - 1];
    cells.forEach((c, i) => {
      const td = document.createElement('td');
      td.textContent = c;
      if (i === 2 && headers[2] === 'p&l') td.className = pnl > 50 ? 'up' : pnl < -50 ? 'down' : '';
      if (i === 1 && headers[1] === 'your p&l') td.className = pnl > 50 ? 'up' : pnl < -50 ? 'down' : '';
      r.append(td);
    });
    t.append(r);
  }
  return t;
}

function drawEquity(canvas, bot, wary) {
  const css = getComputedStyle(document.body);
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth || 600;
  const h = 120;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  let lo = 0;
  let hi = 0;
  for (const s of [bot, wary]) {
    for (const v of s) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  if (hi - lo < 1) hi = lo + 1;
  const x = (i, n) => (i / (n - 1)) * w;
  const y = (v) => h - 4 - ((v - lo) / (hi - lo)) * (h - 8);
  ctx.strokeStyle = css.getPropertyValue('--panel-edge');
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(0, y(0));
  ctx.lineTo(w, y(0));
  ctx.stroke();
  ctx.setLineDash([]);
  const line = (series, color) => {
    if (series.length < 2) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    series.forEach((v, i) => {
      if (i === 0) ctx.moveTo(x(i, series.length), y(v));
      else ctx.lineTo(x(i, series.length), y(v));
    });
    ctx.stroke();
  };
  line(wary, css.getPropertyValue('--green'));
  line(bot, css.getPropertyValue('--you'));
}
