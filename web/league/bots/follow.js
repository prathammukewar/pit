// when the detector thinks somebody knows something, do what they're doing.
// the detector says when, the flow says which way.
const CAP = 60;
const SIZE = 10;
const SPEED = 0.03; // how fast the flow average forgets
const ENTER = 0.9; // how sure the detector has to be to get in
const EXIT = 0; // and how unsure to get out. at 0 it holds until the next alarm

// a running average of lots bought minus lots sold per tick, without counting
// our own orders as evidence
let net = -(state.sent ?? 0);
for (const t of view.trades) net += t.side === 'buy' ? t.qty : -t.qty;
state.flow = (state.flow ?? 0) + SPEED * (net - (state.flow ?? 0));
state.sent = 0;
state.want = state.want ?? 0;
if (!view.bid || !view.ask) return; // halted, or just reopened

if (view.alarm > ENTER) state.want = state.flow > 0 ? CAP : -CAP;
else if (view.alarm < EXIT) state.want = 0;

// trade toward the position we want, 10 lots a tick. counting our own fills
// beats reading view.position, which runs late when there's latency
state.held = state.held ?? 0;
const gap = state.want - state.held;
if (gap !== 0) {
  const got = api.market(gap > 0 ? 'buy' : 'sell', Math.min(Math.abs(gap), SIZE));
  state.sent = gap > 0 ? got : -got;
  state.held += state.sent;
}
