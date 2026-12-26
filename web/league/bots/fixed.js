// quote a constant distance either side of the mid and never think about it.
// the control group for every other market maker here.
const CAP = 60;
const SIZE = 10;
const HALF = 20; // ticks from the mid to each quote
if (!view.bid || !view.ask) return; // halted, or just reopened

const bid = Math.min(Math.floor(view.mid - HALF), view.ask - 1);
const ask = Math.max(Math.ceil(view.mid + HALF), view.bid + 1);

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
