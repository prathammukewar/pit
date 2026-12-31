// A sixty-second round: one market, a hundred-lot limit, and a score at the
// end that somebody else can try to beat on the same seed. Rounds run on the
// clock at one fixed speed, so everybody gets the same sixty seconds.

import { Clock } from './clock.js';
import { money } from './fmt.js';

const TICKS_PER_SEC = 100;
const ROUND_TICKS = 60 * TICKS_PER_SEC;
const WARMUP = 1500; // restart() runs this many before anyone sees the market
const CLIP = 10;
const LIMIT = 100;

const ROWS = [
  ['mm-fixed', 3],
  ['mm-skew', 4],
  ['mm-wary', 5],
];
const LOCKED = ['pause', 'speed', 'vol-mult', 'inf-mult'];

const $ = (id) => document.getElementById(id);

function signed(ticks) {
  return (ticks > 0 ? '+' : '') + money(ticks);
}

function moved(ticks) {
  return `${ticks < 0 ? 'lost' : 'made'} ${money(Math.abs(Math.round(ticks)))}`;
}

// A minute of flat tape is no game, so a round needs an informed trader in it.
// The hidden price doesn't depend on who trades, so a scout run can check.
export function seedWithAction(Sim, base) {
  for (let k = 0; k < 40; k++) {
    const seed = base + k * 1000000;
    const scout = new Sim(seed);
    scout.step(WARMUP + 300);
    let seen = false;
    for (let t = 300; t < ROUND_TICKS - 500 && !seen; t += 100) {
      scout.step(100);
      scout.trades();
      seen = scout.status()[5] === 1;
    }
    scout.free();
    if (seen) return seed;
  }
  return base;
}

export class Round {
  // hooks: { begin(seed), end(), order(buy, qty, closing), cancelAll(), step(n),
  //          account(), tour(), notify(text), dailySeed() }
  constructor(hooks) {
    this.hooks = hooks;
    this.live = false;
    this.starting = false;
    this.warned = -Infinity;
    const beat = new URLSearchParams(location.search).get('beat');
    const n = Math.round(Number(beat));
    this.beat = beat !== null && Number.isFinite(n) && Math.abs(n) < 1e7 ? n : null;
    this.linkedSeed = this.beat === null ? 0 : Math.floor(Number(location.hash.slice(1).split('|')[0]));
    if (!(this.linkedSeed >= 1)) this.beat = null;
  }

  wire() {
    $('round-start').addEventListener('click', () => this.start(this.nextSeed()));
    $('round-tour').addEventListener('click', () => this.hooks.tour());
    $('round-buy').addEventListener('click', () => this.trade(true));
    $('round-sell').addEventListener('click', () => this.trade(false));
    $('round-flat').addEventListener('click', () => this.flatten());
    $('round-again').addEventListener('click', () => this.start(this.seed));
    $('round-copy').addEventListener('click', () => this.copy());
    document.addEventListener('keydown', (e) => {
      if (!this.live || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target instanceof Element && e.target.closest('input, textarea, select')) return;
      const key = e.key.toLowerCase();
      if (key === 'b') this.trade(true);
      if (key === 's') this.trade(false);
      if (key === 'f') this.flatten();
    });
    this.show('idle');
    $('round').hidden = false;
  }

  nextSeed() {
    return this.beat !== null ? this.linkedSeed : this.hooks.dailySeed();
  }

  show(name) {
    for (const part of ['idle', 'live', 'done']) $(`round-${part}`).hidden = part !== name;
    $('round').classList.toggle('live', name === 'live');
    document.body.classList.toggle('in-round', name === 'live');
    for (const id of LOCKED) $(id).disabled = name === 'live';
    if (name !== 'idle') return;
    $('round-pitch').textContent =
      this.beat !== null
        ? `Somebody sent you this market and finished it at ${signed(this.beat)}. You get the same 60 seconds, the same hidden price and the same insider.`
        : 'You get 60 seconds and up to 100 lots against the three market makers. When the chart shades red, somebody who knows where the price is going has started trading. The dashed line that gives it away stays hidden until you finish. Everyone gets the same market today.';
    $('round-start').textContent = this.beat !== null ? 'play their market' : "play today's round";
  }

  start(seed) {
    this.seed = seed;
    this.starting = true;
    this.hooks.begin(seed);
    this.starting = false;
    this.ticks = 0;
    this.clock = new Clock();
    this.base = this.hooks.account();
    this.red = 0;
    this.calm = 0;
    this.prevPnl = this.base[3];
    this.live = true;
    this.show('live');
    // on a phone the round is pinned to the bottom, so bring the chart up instead
    const pinned = getComputedStyle($('round')).position === 'fixed';
    (pinned ? $('chart').closest('.panel') : $('round')).scrollIntoView({ block: 'start' });
    $('round-buy').focus({ preventScroll: true });
    this.draw(this.base);
  }

  // Any restart that isn't ours ends the round without a score.
  onRestart() {
    if (this.starting) return;
    this.live = false;
    if ($('round').hidden) return;
    this.show('idle');
  }

  due(now) {
    return Math.min(this.clock.due(now, TICKS_PER_SEC), ROUND_TICKS - this.ticks);
  }

  // Called after a frame's ticks have run.
  update(stepped, status, accounts) {
    if (!this.live) return;
    this.ticks += stepped;
    this.book(accounts[3], status[5] === 1);
    this.draw(accounts);
    if (this.ticks >= ROUND_TICKS) this.finish(status[5] === 1);
  }

  book(pnl, red) {
    if (red) this.red += pnl - this.prevPnl;
    else this.calm += pnl - this.prevPnl;
    this.prevPnl = pnl;
  }

  draw(accounts) {
    const left = Math.ceil((ROUND_TICKS - this.ticks) / TICKS_PER_SEC);
    $('round-left').textContent = `${left}s`;
    $('round-bar').style.width = `${(100 * this.ticks) / ROUND_TICKS}%`;
    const pos = accounts[1];
    $('round-pos').textContent = pos > 0 ? `+${pos}` : String(pos);
    const pnl = accounts[3];
    $('round-pnl').textContent = signed(pnl);
    $('round-pnl').className = pnl > 0 ? 'up' : pnl < 0 ? 'down' : '';
    $('round-flat').disabled = pos === 0;
  }

  // Would this order, plus everything already resting on its side, break the
  // limit? Returns how much of it fits.
  room(buy, qty, resting) {
    if (!this.live) return qty;
    const pos = this.hooks.account()[1];
    const used = (buy ? pos : -pos) + resting;
    const fits = Math.max(0, Math.min(qty, LIMIT - used));
    const now = performance.now();
    if (fits < qty && now - this.warned > 2500) {
      this.warned = now;
      this.hooks.notify(`the limit in a round is ${LIMIT} lots`);
    }
    return fits;
  }

  trade(buy) {
    if (this.live) this.hooks.order(buy, CLIP);
  }

  flatten() {
    if (!this.live) return;
    const pos = this.hooks.account()[1];
    if (pos !== 0) this.hooks.order(pos < 0, Math.abs(pos));
  }

  // Close out through the book, so nobody wins by shoving the price and
  // marking to it. A halt or a thin book can take a few ticks.
  finish(red) {
    this.live = false;
    this.hooks.cancelAll();
    let acct = this.hooks.account();
    for (let i = 0; i < 600 && acct[1] !== 0; i++) {
      this.hooks.order(acct[1] < 0, Math.abs(acct[1]), true);
      acct = this.hooks.account();
      if (acct[1] !== 0) this.hooks.step(1);
      acct = this.hooks.account();
    }
    this.book(acct[3], red);
    this.hooks.end();
    this.report(acct);
  }

  report(acct) {
    const you = Math.round(acct[3]);
    this.score = you;
    const makers = ROWS.map(([name, i]) => [name, acct[i * 4 + 3] - this.base[i * 4 + 3]]);
    this.beaten = makers.filter(([, pnl]) => you > pnl).length;
    $('round-score').textContent = signed(you);
    $('round-score').className = you > 0 ? 'up' : you < 0 ? 'down' : '';
    const others = makers.map(([name, pnl]) => `${name} ${signed(pnl)}`).join(', ');
    const lines = [];
    if (acct[2] === 0) lines.push(`You never traded. The makers did: ${others}.`);
    else {
      lines.push(`You beat ${this.beaten} of the 3 market makers (${others}).`);
      lines.push(
        `You ${moved(this.red)} while the chart was red and ${moved(this.calm)} the rest of the time.`,
      );
    }
    if (this.beat !== null && this.seed === this.linkedSeed) {
      const gap = you - this.beat;
      lines.push(
        gap > 0
          ? `That beats the ${signed(this.beat)} you were sent by ${money(gap)}.`
          : gap < 0
            ? `You were sent ${signed(this.beat)}, so you are ${money(-gap)} short.`
            : 'That is exactly the score you were sent.',
      );
    }
    $('round-lines').textContent = lines.join(' ');
    this.show('done');
    $('round').scrollIntoView({ block: 'nearest' });
    $('round-copy').focus({ preventScroll: true });
  }

  link() {
    return `${location.origin}${location.pathname}?beat=${this.score}#${this.seed}`;
  }

  copy() {
    const text =
      `I finished a pit round at ${signed(this.score)} and beat ${this.beaten} of the 3 market makers. ` +
      `Same market, your turn: ${this.link()}`;
    navigator.clipboard.writeText(text).then(
      () => this.hooks.notify('copied. paste it to whoever you want to beat.'),
      () => this.hooks.notify(`copy this by hand: ${this.link()}`, 20000, true),
    );
  }
}
