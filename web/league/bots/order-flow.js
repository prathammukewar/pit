// when buyers keep lifting offers, buy with them. cont, kukanov and stoikov
// ("the price impact of order book events", journal of financial econometrics,
// 2014) show short moves are mostly explained by imbalance in the order flow.
// this uses trades alone, which is the coarser half of what they measure.
const CAP = 60;
const SIZE = 10;
const SPEED = 0.008; // how fast the average forgets
const ENTER = 2; // lots a tick, one way, that count as a crowd

// a running average of lots bought minus lots sold per tick, without counting
// our own orders as evidence
let net = -(state.sent ?? 0);
for (const t of view.trades) net += t.side === 'buy' ? t.qty : -t.qty;
state.flow = (state.flow ?? 0) + SPEED * (net - (state.flow ?? 0));
state.sent = 0;
state.want = state.want ?? 0;
if (!view.bid || !view.ask) return; // halted, or just reopened

if (state.flow > ENTER) state.want = CAP;
else if (state.flow < -ENTER) state.want = -CAP;
else if (Math.abs(state.flow) < ENTER / 3) state.want = 0;

// trade toward the position we want, 10 lots a tick. counting our own fills
// beats reading view.position, which runs late when there's latency
state.held = state.held ?? 0;
const gap = state.want - state.held;
if (gap !== 0) {
  const got = api.market(gap > 0 ? 'buy' : 'sell', Math.min(Math.abs(gap), SIZE));
  state.sent = gap > 0 ? got : -got;
  state.held += state.sent;
}
