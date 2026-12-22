import { fit } from './canvas.js';
import { price } from './fmt.js';

const WINDOW = 2600; // ticks of history on screen
const STRIP = 30; // pixels along the bottom for the detector
const GUTTER = 54; // and down the left for labels, so no line runs through them

// Rolling price chart on a canvas: mid, fair value, trade prints, and a wash
// of color over the stretches where the informed trader is active. Along the
// bottom runs the detector's opinion, so its hits, its misses, and how late it
// is can be read straight off the shading above it.
export class Chart {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.samples = [];
    this.trades = [];
    this.refreshColors();
  }

  /// Re-read the palette; called when the viewer switches theme or colors.
  refreshColors() {
    const css = getComputedStyle(document.body);
    this.color = {
      mid: css.getPropertyValue('--text'),
      fair: css.getPropertyValue('--fair'),
      episode: css.getPropertyValue('--episode'),
      buy: css.getPropertyValue('--green'),
      sell: css.getPropertyValue('--red'),
      you: css.getPropertyValue('--you'),
      grid: css.getPropertyValue('--panel-edge'),
      muted: css.getPropertyValue('--muted'),
    };
  }

  reset() {
    this.samples.length = 0;
    this.trades.length = 0;
  }

  push(series, trades) {
    for (let i = 0; i < series.length; i += 5) {
      this.samples.push({
        tick: series[i],
        mid: series[i + 1],
        fair: series[i + 2],
        ep: series[i + 3] === 1,
        alarm: series[i + 4],
      });
    }
    for (let i = 0; i < trades.length; i += 6) {
      this.trades.push({
        tick: trades[i],
        px: trades[i + 1],
        buy: trades[i + 3] === 1,
        you: trades[i + 4] === 1 || trades[i + 5] === 1,
      });
    }
    if (this.samples.length > WINDOW) this.samples.splice(0, this.samples.length - WINDOW);
    const oldest = this.samples.length ? this.samples[0].tick : 0;
    while (this.trades.length && this.trades[0].tick < oldest) this.trades.shift();
  }

  draw() {
    const { canvas, ctx } = this;
    const [w, full] = fit(canvas, ctx);
    const h = full - STRIP;
    if (this.samples.length < 2) return;

    const t0 = this.samples[0].tick;
    const t1 = this.samples[this.samples.length - 1].tick;
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of this.samples) {
      lo = Math.min(lo, s.mid);
      hi = Math.max(hi, s.mid);
      if (this.hideFair) continue;
      lo = Math.min(lo, s.fair);
      hi = Math.max(hi, s.fair);
    }
    const pad = Math.max(3, (hi - lo) * 0.08);
    lo -= pad;
    hi += pad;
    const x = (t) => GUTTER + ((t - t0) / (t1 - t0)) * (w - GUTTER);
    const y = (p) => h - ((p - lo) / (hi - lo)) * h;

    // Episode shading first, underneath everything.
    ctx.fillStyle = this.color.episode;
    let start = null;
    for (const s of this.samples) {
      if (s.ep && start === null) start = s.tick;
      if (!s.ep && start !== null) {
        ctx.fillRect(x(start), 0, x(s.tick) - x(start), full);
        start = null;
      }
    }
    if (start !== null) ctx.fillRect(x(start), 0, x(t1) - x(start), full);

    // A few horizontal gridlines with price labels.
    ctx.strokeStyle = this.color.grid;
    ctx.fillStyle = this.color.muted;
    ctx.font = '10px ui-monospace, monospace';
    ctx.lineWidth = 1;
    const step = niceStep(hi - lo);
    for (let p = Math.ceil(lo / step) * step; p < hi; p += step) {
      ctx.beginPath();
      ctx.moveTo(GUTTER, y(p));
      ctx.lineTo(w, y(p));
      ctx.stroke();
      if (y(p) > 5 && y(p) < h - 5) ctx.fillText(price(p), 0, y(p) + 3);
    }

    this.drawAlarm(x, w, full);
    if (!this.hideFair) line(ctx, this.samples, x, y, (s) => s.fair, this.color.fair, [4, 4]);
    line(ctx, this.samples, x, y, (s) => s.mid, this.color.mid, []);

    // Buys point up, sells point down, so the side reads even without the
    // color. Your own fills are squares in amber.
    for (const t of this.trades) {
      const tx = x(t.tick);
      const ty = y(t.px);
      if (t.you) {
        ctx.fillStyle = this.color.you;
        ctx.fillRect(tx - 2.5, ty - 2.5, 5, 5);
        continue;
      }
      ctx.fillStyle = t.buy ? this.color.buy : this.color.sell;
      ctx.beginPath();
      if (t.buy) {
        ctx.moveTo(tx, ty - 2);
        ctx.lineTo(tx + 2, ty + 1.5);
        ctx.lineTo(tx - 2, ty + 1.5);
      } else {
        ctx.moveTo(tx, ty + 2);
        ctx.lineTo(tx + 2, ty - 1.5);
        ctx.lineTo(tx - 2, ty - 1.5);
      }
      ctx.fill();
    }
  }

  drawAlarm(x, w, bottom) {
    const { ctx, samples } = this;
    const top = bottom - STRIP + 8;
    const y = (p) => bottom - p * (bottom - top);
    ctx.strokeStyle = this.color.grid;
    ctx.beginPath();
    ctx.moveTo(GUTTER, top - 4);
    ctx.lineTo(w, top - 4);
    ctx.stroke();

    ctx.fillStyle = this.color.muted;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.moveTo(x(samples[0].tick), bottom);
    for (const s of samples) ctx.lineTo(x(s.tick), y(s.alarm));
    ctx.lineTo(x(samples[samples.length - 1].tick), bottom);
    ctx.fill();
    ctx.globalAlpha = 1;

    const now = Math.round(100 * samples[samples.length - 1].alarm);
    ctx.fillStyle = this.color.mid;
    ctx.fillText('detector', 0, top + 8);
    ctx.fillText(`${now}%`, 0, top + 20);
  }
}

function line(ctx, samples, x, y, get, color, dash) {
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.2;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(x(samples[0].tick), y(get(samples[0])));
  for (const s of samples) ctx.lineTo(x(s.tick), y(get(s)));
  ctx.stroke();
  ctx.setLineDash([]);
}

// Pick a gridline spacing that lands on round prices: 10 ticks, 25, 50...
function niceStep(range) {
  const options = [5, 10, 25, 50, 100, 250, 500, 1000];
  for (const s of options) if (range / s <= 6) return s;
  return 2000;
}
