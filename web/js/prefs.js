// Apply saved display preferences before the first paint so the page never
// flashes the wrong theme. A plain script, loaded in the head on purpose.
try {
  const theme = localStorage.getItem('pit-theme');
  const palette = localStorage.getItem('pit-palette');
  if (theme) document.documentElement.dataset.theme = theme;
  if (palette) document.documentElement.dataset.palette = palette;
} catch {
  // no storage, no preferences
}

// What sits under the market waits for the market, or it would get pushed
// down the page when the engine arrives. main.js takes this off.
document.documentElement.classList.add('starting');
setTimeout(() => {
  const root = document.documentElement;
  if (!root.classList.contains('starting')) return;
  root.classList.remove('starting');
  document.getElementById('loading').textContent = 'Still loading. If nothing shows up soon, reload the page.';
}, 12000);
