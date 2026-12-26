// The bot league: fourteen known strategies on the same markets, played by
// league/run.mjs ahead of time. This file only draws the table, and opens a
// bot in the lab when somebody clicks its name.

import { ROSTER } from '../league/roster.js';

const $ = (id) => document.getElementById(id);
const GAMES = ['alone', 'together'];

const dollars = (v) => `${v < 0 ? '-' : ''}$${Math.abs(v).toFixed(2)}`;
const whole = (v) => `$${Math.round(v)}`;
const place = ([from, to]) => (from === to ? String(from) : `${from}-${to}`);
const list = (names) => names.join(' and ');

// 1 for clearly makes money, -1 for clearly loses it, 0 for can't say.
const sign = (r) => (r.pnl > r.give ? 1 : r.pnl < -r.give ? -1 : 0);
const color = (r) => ['down', '', 'up'][sign(r) + 1];

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

export class League {
  // open(code, message) puts a bot in the lab's editor.
  constructor(open) {
    this.open = open;
    this.info = new Map(ROSTER.map((bot) => [bot.id, bot]));
    this.wanted = location.hash === '#league'; // read now, the seed replaces it
  }

  async load() {
    const res = await fetch(new URL('../league/results.json', import.meta.url));
    if (!res.ok) return; // no results, no section
    this.table = await res.json();
    for (const game of GAMES) $(`league-${game}`).addEventListener('click', () => this.show(game));
    $('league').hidden = false;
    this.lead();
    this.method();
    this.show('alone');
    if (this.wanted) $('league').scrollIntoView();
  }

  names(bots) {
    return list(bots.map((bot) => this.info.get(bot.id).name));
  }

  // The part somebody should walk away with, worked out from the results so it
  // can't go stale.
  lead() {
    const { bots } = this.table;
    const first = (game) => bots.filter((bot) => bot[game].place[0] === 1);
    const [solo, crowd] = [first('alone'), first('together')];
    const earned = bots.filter((bot) => sign(bot.alone) > 0);
    const turned = earned.filter((bot) => sign(bot.together) < 0);

    const top = Math.max(...bots.map((bot) => bot.alone.pnl));
    const opening =
      solo.length > 1
        ? `Alone, ${this.names(solo)} are too close to call at the top.`
        : `Alone, ${this.names(solo)} makes the most, about ${whole(top)} a season.`;
    const change =
      this.names(solo) === this.names(crowd)
        ? 'the top stays the same'
        : `${this.names(crowd)} ${crowd.length > 1 ? 'come out on top' : 'wins'} instead`;
    const cost = turned.length ? `, and ${turned.length} of the ${earned.length} that made money start losing it` : '';
    $('league-lead').textContent = `${opening} Put all of them in one market and ${change}${cost}.`;
  }

  show(game) {
    const other = GAMES.find((g) => g !== game);
    for (const g of GAMES) $(`league-${g}`).setAttribute('aria-pressed', String(g === game));
    $('league-other').textContent = `place ${other}`;

    // One scale for both games, or switching between them would hide the drop.
    const { bots, house } = this.table;
    const ends = [...bots, house].flatMap((b) => GAMES.flatMap((g) => [b[g].pnl - b[g].give, b[g].pnl + b[g].give]));
    const scale = { lo: Math.min(0, ...ends), hi: Math.max(0, ...ends) };

    const rows = [
      ...bots.map((bot) => ({ pnl: bot[game].pnl, tr: this.row(bot, bot[game], bot[other], scale) })),
      { pnl: house[game].pnl, tr: this.houseRow(house[game], scale) },
    ];
    rows.sort((a, b) => b.pnl - a.pnl);
    $('league-rows').replaceChildren(...rows.map((row) => row.tr));
  }

  row(bot, r, elsewhere, scale) {
    const { name, idea, source } = this.info.get(bot.id);
    const about = el('span', { className: 'idea', textContent: idea });
    if (source) about.append(' (', el('a', { href: source.url, textContent: source.text }), ')');
    const open = el('button', { type: 'button', className: 'open', textContent: name });
    open.dataset.tip = 'Open this bot in the lab.';
    open.addEventListener('click', () => this.openBot(bot.id));

    const [from, to] = r.place;
    const rank = el('td', { textContent: place(r.place) });
    if (from !== to) rank.dataset.tip = `It belongs somewhere from ${from} to ${to}. The bots next to it are too close to put in order.`;

    // An arrow only when the two ranges don't overlap.
    const moved = elsewhere.place[0] > to ? 'down' : elsewhere.place[1] < from ? 'up' : '';
    const arrow = { up: ' ▲', down: ' ▼', '': '' }[moved];
    return el(
      'tr',
      {},
      rank,
      el('th', { scope: 'row' }, open, about),
      this.money(r),
      this.plot(r, scale),
      el('td', { textContent: whole(r.drawdown) }),
      el('td', { className: 'wide', textContent: r.held.toFixed(0) }),
      el('td', { className: 'wide', textContent: r.perLot === null ? '-' : `${r.perLot.toFixed(2)}¢` }),
      el('td', { className: moved, textContent: place(elsewhere.place) + arrow }),
    );
  }

  houseRow(r, scale) {
    const none = (className = '') => el('td', { className, textContent: '-' });
    return el(
      'tr',
      { className: 'house' },
      none(),
      el('th', { scope: 'row' }, 'mm-wary', el('span', { className: 'idea', textContent: 'the best house desk, for scale' })),
      this.money(r),
      this.plot(r, scale),
      none(),
      none('wide'),
      none('wide'),
      none(),
    );
  }

  money(r) {
    return el(
      'td',
      { className: 'money' },
      el('span', { className: color(r), textContent: dollars(r.pnl) }),
      el('span', { className: 'give', textContent: ` ±${r.give.toFixed(2)}` }),
    );
  }

  // A bar from zero to the average, with a whisker for the 95% interval.
  plot(r, { lo, hi }) {
    const at = (v) => `${(100 * (v - lo)) / (hi - lo)}%`;
    const mark = (className, from, to) => {
      const i = el('i', { className });
      i.style.left = at(from);
      if (to !== undefined) i.style.width = `${(100 * (to - from)) / (hi - lo)}%`;
      return i;
    };
    const td = el(
      'td',
      { className: 'plot' },
      el(
        'div',
        { className: `range ${color(r)}` },
        mark('bar', Math.min(0, r.pnl), Math.max(0, r.pnl)),
        mark('zero', 0),
        mark('reach', r.pnl - r.give, r.pnl + r.give),
      ),
    );
    td.setAttribute('aria-hidden', 'true'); // the cell before it has the numbers
    return td;
  }

  async openBot(id) {
    const { name } = this.info.get(id);
    const res = await fetch(new URL(`../league/bots/${id}.js`, import.meta.url));
    if (!res.ok) return;
    const { seed, pnl } = this.table.check;
    this.open(
      await res.text(),
      `${name}, exactly as it played. to check the table: restart on seed ${seed}, run a season, and it should make ${dollars(pnl[id])}.`,
    );
  }

  method() {
    const { draw, seasons, bots } = this.table;
    $('league-count').textContent = `${bots.length} known strategies, the same ${seasons} markets`;
    $('league-round').href = `https://api.drand.sh/${draw.chain}/public/${draw.round}`;
    $('league-round').textContent = `round ${draw.round.toLocaleString('en-US')}`;
    $('league-commit').href = `https://github.com/prathammukewar/pit/commit/${draw.commit}`;
    $('league-commit').textContent = draw.commit.slice(0, 7);
  }
}
