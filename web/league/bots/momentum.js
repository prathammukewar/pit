// if the price moved a lot lately, bet that it keeps going. moskowitz, ooi and
// pedersen found this works across futures over months ("time series momentum",
// journal of financial economics, 2012). here it gets a few seconds.
const CAP = 60;
const SIZE = 10;
const LOOKBACK = 200; // ticks
const ENTER = 4; // ticks of move that count as a trend
if (!view.bid || !view.ask) return; // halted, or just reopened

state.mids = state.mids ?? [];
state.want = state.want ?? 0;
state.mids.push(view.mid);
if (state.mids.length > LOOKBACK) state.mids.shift();

const move = view.mid - state.mids[0];
if (move > ENTER) state.want = CAP;
else if (move < -ENTER) state.want = -CAP;
else if (Math.abs(move) < ENTER / 2) state.want = 0;

// trade toward the position we want, 10 lots a tick. counting our own fills
// beats reading view.position, which runs late when there's latency
state.held = state.held ?? 0;
const gap = state.want - state.held;
if (gap !== 0) {
  const got = api.market(gap > 0 ? 'buy' : 'sell', Math.min(Math.abs(gap), SIZE));
  state.held += gap > 0 ? got : -got;
}
