// Size a canvas's pixels to its box on screen and clear it. The rounding
// matters: at 125% zoom the exact size is a fraction, a canvas can't hold
// one, and comparing the two would reallocate it on every frame.
export function fit(canvas, ctx) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const pw = Math.round(w * dpr);
  const ph = Math.round(h * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return [w, h];
}
