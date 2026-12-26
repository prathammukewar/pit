// avellaneda and stoikov, "high-frequency trading in a limit order book"
// (quantitative finance, 2008), equations 29 and 30. slide the mid against
// inventory by q * gamma * variance * time left, then quote the spread that
// best trades off fills against edge.
//
// the paper counts down to the close. this floor has no close, so time left
// stays at HORIZON. the market's own numbers come from league/measure.mjs.
const CAP = 60;
const SIZE = 10;
const GAMMA = 0.04; // risk aversion
const HORIZON = 100; // ticks
const VARIANCE = 0.21; // of the mid, per tick
const K = 1.48; // how fast fills dry up as a quote moves away
if (!view.bid || !view.ask) return; // halted, or just reopened

const q = view.position / SIZE; // the paper trades one unit at a time
const risk = GAMMA * VARIANCE * HORIZON;
const center = view.mid - q * risk;
const half = (risk + (2 / GAMMA) * Math.log(1 + GAMMA / K)) / 2;
const bid = Math.min(Math.floor(center - half), view.ask - 1);
const ask = Math.max(Math.ceil(center + half), view.bid + 1);

// one order a side at the price we want, topped up when it gets half eaten,
// and never more than 60 lots either way
const quote = (side, price, room) => {
  let live = false;
  for (const o of view.orders) {
    if (o.side !== side) continue;
    if (o.price === price && o.qty * 2 >= SIZE && room >= SIZE) live = true;
    else api.cancel(o.id);
  }
  if (!live && room >= SIZE && price > 0) api.limit(side, price, SIZE);
};
quote('buy', bid, CAP - view.position);
quote('sell', ask, CAP + view.position);
