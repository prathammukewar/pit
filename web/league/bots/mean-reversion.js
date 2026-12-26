// when the price strays from its average, bet that it comes back. it works
// its orders at the touch instead of paying the spread, because the moves it
// wants are barely bigger than the spread.
const CAP = 60;
const SIZE = 10;
const WINDOW = 50; // ticks in the average
const ENTER = 20; // ticks away from it before betting
if (!view.bid || !view.ask) return; // halted, or just reopened

state.average = state.average ?? view.mid;
state.want = state.want ?? 0;
state.average += (view.mid - state.average) / WINDOW;

const away = view.mid - state.average;
if (away > ENTER) state.want = -CAP;
else if (away < -ENTER) state.want = CAP;
else if (away * state.want >= 0) state.want = 0; // it came back

// trade toward the position we want, 10 lots a tick
const gap = state.want - view.position;
const side = gap > 0 ? 'buy' : 'sell';
const price = gap > 0 ? view.bid : view.ask;
const size = Math.min(Math.abs(gap), SIZE);
let live = false;
for (const o of view.orders) {
  if (o.side === side && o.price === price && o.qty <= size) live = true;
  else api.cancel(o.id);
}
if (!live && size > 0) api.limit(side, price, size);
