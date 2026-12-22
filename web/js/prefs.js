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
