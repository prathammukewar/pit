import init, { PitSim } from '../pkg/pit_wasm.js';
import { Ladder } from './ladder.js';
import { Chart } from './chart.js';
import { Tape } from './tape.js';
import { Desks } from './desks.js';
import { Depth } from './depth.js';
import { Heatmap } from './heatmap.js';
import { BotLab, Season } from './botlab.js';
import { SoundFx } from './sound.js';
import { League } from './league.js';
import { installTooltips } from './tooltip.js';
import { Tour } from './tour.js';
import { Round, seedWithAction } from './round.js';
import { Clock } from './clock.js';
import { money, lots, price } from './fmt.js';

const $ = (id) => document.getElementById(id);

let engine = null; // the wasm module's exports
let sim = null;
let seed = 0;
let paused = false;
let tickCost = 0; // engine time per tick in microseconds, measured at warmup
let lastStatus = null;
let lastAccounts = null;
let lastTradePx = 0;
let wasEpisode = false;
let wasHalted = false;
let lastFillToast = 0;
let lastHeadline = 0;
let epoch = 0; // goes up on every restart, so late answers can be dropped
let waiting = false; // a hired bot is working out its next few ticks
const queue = []; // clicks that landed in the meantime
const clock = new Clock();
const TICKS_PER_SEC = 60; // at 1x

// What the wire says when informed flow shows up. Deliberately cryptic: the
// desks that matter already know, and you are not one of the desks that
// matter.
const HEADLINES = [
  'unusual size on the tape',
  'someone is in a hurry',
  'the phones upstairs are ringing',
  'big footprints in the book',
  'a desk is leaning hard on one side',
  'flow has an opinion',
  'somebody read tomorrow\'s paper',
  'the crowd is one step behind again',
];

// One-time tips, remembered across visits where the browser allows it.
const tips = (() => {
  try {
    return JSON.parse(localStorage.getItem('pit-tips')) || {};
  } catch {
    return {};
  }
})();

function tipOnce(key, text) {
  if (tips[key]) return;
  tips[key] = 1;
  try {
    localStorage.setItem('pit-tips', JSON.stringify(tips));
  } catch {
    // private windows forget, which just means the tip shows again
  }
  notify(text, 7000);
}

function notify(text, ttl = 3500, keep = false) {
  const box = $('toasts');
  const toast = document.createElement('div');
  toast.className = keep ? 'toast keep' : 'toast';
  toast.textContent = text;
  box.append(toast);
  requestAnimationFrame(() => toast.classList.add('show'));
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  }, ttl);
  while (box.children.length > 3) box.firstChild.remove();
}

const chart = new Chart($('chart'));
const tape = new Tape($('tape'));
const desks = new Desks($('desks'));
const depthChart = new Depth($('depth'));
const heatmap = new Heatmap($('heatmap'));
const botLab = new BotLab({
  notify,
  market: () => ({ memory: engine.memory.buffer.slice(0), address: sim.__wbg_ptr, last: lastTradePx }),
  fired: () =>
    whenFree(() => {
      const orders = sim.bot_orders();
      for (let i = 0; i < orders.length; i += 4) sim.bot_cancel(orders[i]);
    }),
});
const season = new Season(() => seed, getConditions, () => botLab.latency());
const league = new League((code, message) => {
  botLab.write(code);
  botLab.status(message);
});
const sound = new SoundFx();
const tour = new Tour(() => {
  tips.tour = 1;
  try {
    localStorage.setItem('pit-tips', JSON.stringify(tips));
  } catch {
    // fine
  }
});

// The visitor's hands. A hired bot trades on its own copy of this market, so
// whatever happens here is repeated over there.
const hand = {};
for (const name of ['user_market', 'user_limit', 'user_cancel', 'set_conditions']) {
  hand[name] = (...args) => {
    botLab.saw(name, args);
    return sim[name](...args);
  };
}

// Do it now, or in the few milliseconds it takes the bot to answer.
function whenFree(fn) {
  if (waiting) queue.push(fn);
  else fn();
}

let viewMode = 'chart';
const round = new Round({
  begin: (s) => {
    $('vol-mult').value = '1';
    $('inf-mult').value = '1';
    if (paused) togglePause();
    restart(s);
    hideFair(true);
    if (botLab.running) notify('your bot sits this round out.');
  },
  end: () => {
    hideFair(false);
    if (!paused) togglePause();
    render();
    $('toasts').replaceChildren();
  },
  order: (buy, qty, closing) => {
    if (closing) sim.user_market(buy, qty);
    else marketOrder(buy, qty);
  },
  cancelAll: () => {
    const orders = sim.user_orders();
    for (let i = 0; i < orders.length; i += 4) sim.user_cancel(orders[i]);
  },
  step: (n) => sim.step(n),
  account: () => Array.from(sim.accounts()),
  tour: () => tour.start(),
  notify,
  dailySeed: () => seedWithAction(PitSim, todaysSeed()),
});

function getConditions() {
  return { vol: Number($('vol-mult').value), informed: Number($('inf-mult').value) };
}

function applyConditions(announce) {
  const c = getConditions();
  if (!announce) return sim.set_conditions(c.vol, c.informed);
  whenFree(() => hand.set_conditions(c.vol, c.informed));
  notify(`conditions: volatility ${c.vol}x, informed flow ${c.informed}x`);
}

// The dashed line gives the game away, so a round takes it off the chart and
// out of the legend until it's over.
function hideFair(yes) {
  chart.hideFair = yes;
  $('fair-key').hidden = yes;
}

const ladder = new Ladder($('ladder'), (side, px) => {
  if (sim) whenFree(() => placeLimit(side === 'buy', px));
});

function orderQty() {
  const q = Math.floor(Number($('qty').value));
  if (q >= 1 && q <= 500) return q;
  notify('qty needs to be between 1 and 500');
  return 0;
}

function placeLimit(buy, px) {
  if (marketClosed()) return;
  let qty = orderQty();
  if (!qty || !px) return;
  qty = round.room(buy, qty, restingOn(buy));
  if (!qty) return;
  const id = hand.user_limit(buy, px, qty);
  const orders = sim.user_orders();
  for (let i = 0; i < orders.length; i += 4) {
    if (orders[i] === id) {
      notify(`resting: ${buy ? 'buy' : 'sell'} ${orders[i + 3]} @ ${price(px)}`);
      break;
    }
  }
  render();
}

function restart(newSeed) {
  seed = newSeed;
  epoch++;
  waiting = false;
  queue.length = 0;
  hideFair(false);
  round.onRestart();
  history.replaceState(null, '', `#${seed}`);
  $('seed').value = seed;
  sim?.free();
  sim = new PitSim(seed);
  applyConditions(false);
  chart.reset();
  heatmap.reset();
  tape.reset();
  desks.reset();
  botLab.desync(true);
  lastTradePx = 0;
  // Run the market in before showing it, so the chart opens with history
  // instead of a lonely dot. The pre-open trades don't hit the tape. A batch
  // this long is also the one honest way to time the engine from JS, since
  // performance.now is too coarse to measure a frame's worth of ticks.
  const t0 = performance.now();
  sim.step(1500);
  tickCost = ((performance.now() - t0) * 1000) / 1500;
  chart.push(sim.series(), []);
  sim.trades();
  render();
}

function render(pending) {
  const status = sim.status();
  const trades = pending ?? Array.from(sim.trades());
  const orders = sim.user_orders();
  const accounts = sim.accounts();
  const depth = sim.depth(16);
  lastStatus = status;
  lastAccounts = accounts;
  chart.push(sim.series(), trades);
  heatmap.push(depth, status, trades);
  if (viewMode === 'heat') heatmap.draw();
  else chart.draw();
  ladder.draw(depth, status, orders);
  depthChart.draw(depth, status);
  tape.push(trades);
  desks.draw(accounts, status);
  drawUser(accounts, orders);
  $('flatten').disabled = accounts[1] === 0;

  if (trades.length) lastTradePx = trades[trades.length - 5];
  const bb = status[1] ? price(status[1]) : '?';
  const ba = status[2] ? price(status[2]) : '?';
  $('quote-line').textContent =
    `${bb} / ${ba}` + (lastTradePx ? `, last ${price(lastTradePx)}` : '');

  const episode = status[5] === 1;
  $('episode-pill').hidden = !episode;
  if (episode && !wasEpisode) {
    tipOnce(
      'episode',
      'that shading is informed flow: someone can see where the price is headed. watch the desks table.',
    );
    sound.episode();
    const now = performance.now();
    if (now - lastHeadline > 12000 && Number($('speed').value) <= 8) {
      lastHeadline = now;
      notify(`wire: ${HEADLINES[Math.floor(status[0] / 977) % HEADLINES.length]}`);
    }
  }
  wasEpisode = episode;

  const halted = status[7] === 1;
  $('halt-pill').hidden = !halted;
  if (halted && !wasHalted) {
    notify('trading halted: that move tripped the circuit breaker. all resting orders purged.');
    sound.halt();
  }
  if (!halted && wasHalted) {
    notify('reopened. mind the gap.');
    sound.reopen();
  }
  wasHalted = halted;

  for (let i = 0; i < trades.length; i += 6) {
    sound.trade(trades[i + 3] === 1);
  }

  // Your fills, batched per frame so a burst reads as one line.
  let filled = 0;
  let notional = 0;
  for (let i = 0; i < trades.length; i += 6) {
    if (trades[i + 4] === 1 || trades[i + 5] === 1) {
      filled += trades[i + 2];
      notional += trades[i + 1] * trades[i + 2];
    }
  }
  if (filled > 0) {
    tipOnce('fill', 'p&l marks to the mid while you hold. flatten gets you out in one click.');
    const now = performance.now();
    if (now - lastFillToast > 1500) {
      lastFillToast = now;
      notify(`filled ${filled} @ ${price(notional / filled)}`);
    }
  }

  $('perf').textContent =
    `tick ${status[0]} | engine ${tickCost.toFixed(1)} us/tick in wasm | ` +
    `same seed, same market: #${seed}`;
}

function drawUser(accounts, orders) {
  const stats = $('user-stats');
  const pnl = accounts[3];
  stats.replaceChildren(
    stat('position', accounts[1] > 0 ? `+${accounts[1]}` : String(accounts[1])),
    stat('volume', lots(accounts[2])),
    stat('p&l', money(pnl), pnl > 50 ? 'up' : pnl < -50 ? 'down' : ''),
  );
  const list = $('orders');
  list.replaceChildren();
  if (orders.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = 'no open orders. click a price in the book, or join bid / join ask.';
    list.append(empty);
  }
  for (let i = 0; i < orders.length; i += 4) {
    const id = orders[i];
    const row = document.createElement('div');
    row.className = 'order-row';
    const label = document.createElement('span');
    const buy = orders[i + 1] === 1;
    label.textContent = `${buy ? 'buy' : 'sell'} ${orders[i + 3]} @ ${price(orders[i + 2])}`;
    label.style.color = buy ? 'var(--green)' : 'var(--red)';
    const cancel = document.createElement('button');
    cancel.textContent = 'x';
    cancel.dataset.tip = 'cancel this order';
    cancel.setAttribute('aria-label', `cancel ${label.textContent}`);
    cancel.addEventListener('click', () =>
      whenFree(() => {
        hand.user_cancel(id);
        render();
      }),
    );
    row.append(label, cancel);
    list.append(row);
  }
}

function stat(k, v, cls = '') {
  const div = document.createElement('div');
  const key = document.createElement('span');
  key.className = 'k';
  key.textContent = k;
  const val = document.createElement('span');
  val.textContent = v;
  if (cls) val.className = cls;
  div.append(key, val);
  return div;
}

function frame(now) {
  requestAnimationFrame(frame);
  if (!sim || paused || waiting) return;
  const n = round.live ? round.due(now) : clock.due(now, TICKS_PER_SEC * Number($('speed').value));
  if (n === 0) return;
  if (!botLab.running || round.live) return advance(n);

  // The bot plays these ticks out on its copy first and answers with what it
  // sent on each one.
  waiting = true;
  const asked = epoch;
  botLab.plan(n).then((plan) => {
    if (asked !== epoch) return;
    waiting = false;
    advance(n, plan);
    for (const fn of queue.splice(0)) fn();
  });
}

function advance(n, plan) {
  let trades = [];
  if (plan) {
    for (const orders of plan.ticks) {
      sim.step(1);
      for (const v of sim.trades()) trades.push(v);
      for (const [name, ...args] of orders) sim[name](...args);
    }
    // Same start, same orders, so the two copies have to agree. If they ever
    // don't, the live market is right and the bot gets a new copy.
    const [tick, , , mid] = sim.status();
    if (plan.crash) botLab.crashed(plan.crash);
    else if (tick !== plan.tick || mid !== plan.mid) botLab.desync(false);
  } else {
    sim.step(n);
    trades = sim.trades();
  }
  render(trades);
  round.update(n, lastStatus, lastAccounts);
}

function wire() {
  $('restart').addEventListener('click', () => {
    const s = Math.floor(Number($('seed').value));
    restart(s >= 1 ? s : randomSeed());
  });
  $('pause').addEventListener('click', togglePause);
  const onClick = (id, fn) => $(id).addEventListener('click', () => whenFree(fn));
  onClick('buy', () => marketOrder(true));
  onClick('sell', () => marketOrder(false));
  onClick('join-bid', () => placeLimit(true, lastStatus[1]));
  onClick('join-ask', () => placeLimit(false, lastStatus[2]));
  onClick('flatten', () => {
    const pos = sim.accounts()[1];
    if (pos === 0 || marketClosed()) return;
    hand.user_market(pos < 0, Math.abs(pos));
    render();
  });
  $('today').addEventListener('click', () => {
    restart(todaysSeed());
    notify('today\'s market: everyone in the world gets this exact seed today.');
  });
  $('sound').addEventListener('click', () => {
    $('sound').textContent = sound.toggle() ? 'on' : 'off';
  });
  $('settings-toggle').addEventListener('click', () => {
    const panel = $('settings');
    panel.hidden = !panel.hidden;
    $('settings-toggle').setAttribute('aria-expanded', String(!panel.hidden));
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!panel.hidden) panel.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' });
  });
  $('tour').addEventListener('click', () => tour.start());
  $('view-toggle').addEventListener('click', () => {
    viewMode = viewMode === 'chart' ? 'heat' : 'chart';
    $('view-toggle').textContent = viewMode === 'heat' ? 'show chart' : 'show heatmap';
    document.querySelector('.legend').hidden = viewMode === 'heat';
    $('chart').hidden = viewMode === 'heat';
    $('heatmap').hidden = viewMode !== 'heat';
    if (sim) render();
  });
  $('vol-mult').addEventListener('change', () => applyConditions(true));
  $('inf-mult').addEventListener('change', () => applyConditions(true));
  $('share').addEventListener('click', () => {
    const url = `${location.origin}${location.pathname}#${seed}`;
    navigator.clipboard.writeText(url).then(
      () => notify('link copied. same seed, same market.'),
      () => notify(`copy this by hand: ${url}`, 20000, true),
    );
  });
  document.addEventListener('keydown', (e) => {
    // Space pauses, unless focus is on something that uses space itself.
    const busy =
      e.target instanceof Element &&
      e.target.closest('input, textarea, select, button, [role="button"], summary');
    if (e.code === 'Space' && !busy) {
      e.preventDefault();
      togglePause();
    }
  });

  $('theme').addEventListener('click', () => {
    const root = document.documentElement;
    root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
    remember('pit-theme', root.dataset.theme);
    applyPrefs();
  });
  $('palette').addEventListener('click', () => {
    const root = document.documentElement;
    if (root.dataset.palette === 'cb') delete root.dataset.palette;
    else root.dataset.palette = 'cb';
    remember('pit-palette', root.dataset.palette || '');
    applyPrefs();
  });
}

function remember(key, value) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    // no storage means the preference lasts for this visit only
  }
}

// Sync the preference buttons and every canvas that caches palette colors.
function applyPrefs() {
  const root = document.documentElement;
  $('theme').textContent = root.dataset.theme === 'light' ? 'light' : 'dark';
  $('palette').textContent = root.dataset.palette === 'cb' ? 'blue/orange' : 'green/red';
  chart.refreshColors();
  depthChart.refreshColors();
  heatmap.refreshColors();
  if (sim) render();
}

function marketOrder(buy, size) {
  if (marketClosed()) return;
  const asked = size ?? orderQty();
  if (!asked) return;
  const qty = round.room(buy, asked, restingOn(buy));
  if (!qty) return;
  hand.user_market(buy, qty);
  render();
}

function marketClosed() {
  if (lastStatus && lastStatus[7] === 1) {
    notify('the market is halted. nobody trades, not even you.');
    return true;
  }
  return false;
}

function togglePause() {
  if (round.live) return;
  paused = !paused;
  $('pause').textContent = paused ? 'resume' : 'pause';
}

function restingOn(buy) {
  const orders = sim.user_orders();
  let sum = 0;
  for (let i = 0; i < orders.length; i += 4) {
    if ((orders[i + 1] === 1) === buy) sum += orders[i + 3];
  }
  return sum;
}

function todaysSeed() {
  const d = new Date();
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
}

function randomSeed() {
  return 1 + Math.floor(Math.random() * 999999);
}

init()
  .then((exports) => {
    engine = exports;
    $('loading').hidden = true;
    $('app').hidden = false;
    document.documentElement.classList.remove('starting');
    wire();
    round.wire();
    installTooltips();
    applyPrefs();
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      $('speed').value = '1';
    }
    // The hash is "seed" or "seed|bot code"; the bot lab handles the code.
    const fromHash = Math.floor(Number(location.hash.slice(1).split('|')[0]));
    restart(fromHash >= 1 ? fromHash : randomSeed());
    requestAnimationFrame(frame);
    league.load().catch(() => {}); // the floor works fine without it
  })
  .catch((err) => {
    document.documentElement.classList.remove('starting');
    $('loading').textContent = ['localhost', '127.0.0.1'].includes(location.hostname)
      ? 'The engine failed to load. If you are running from a clone, build it first: ' +
        'wasm-pack build wasm --target web --release --out-dir ../web/pkg'
      : 'The market did not load. Check your connection and reload the page. If it keeps happening, try a newer browser.';
    console.error(err);
  });
