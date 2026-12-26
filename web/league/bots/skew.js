// the same constant spread, slid against whatever we're holding. long, and
// both quotes drop until somebody takes it off our hands.
const CAP = 60;
const SIZE = 10;
const HALF = 1; // ticks from the center to each quote
const SKEW = 0.12; // ticks of slide per lot held
if (!view.bid || !view.ask) return; // halted, or just reopened

const center = view.mid - view.position * SKEW;
const bid = Math.min(Math.floor(center - HALF), view.ask - 1);
const ask = Math.max(Math.ceil(center + HALF), view.bid + 1);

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
