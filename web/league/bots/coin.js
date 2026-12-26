// flip a coin. every so often it buys or sells at the market for no reason,
// and tries to hold no more than 60 lots. this is what the spread costs you
// when you know nothing.
const CAP = 60;
const SIZE = 10;
const ODDS = 0.02; // chance of trading on any tick

// a little random number generator (park and miller, 1988). Math.random would
// give a different season every time, and nobody could check it.
state.seed = state.seed ?? 1988;
const roll = () => {
  state.seed = (state.seed * 48271) % 2147483647;
  return state.seed / 2147483647;
};

if (roll() < ODDS) {
  const side = roll() < 0.5 ? 'buy' : 'sell';
  const after = view.position + (side === 'buy' ? SIZE : -SIZE);
  if (Math.abs(after) <= CAP) api.market(side, SIZE);
}
