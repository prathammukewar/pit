// guéant, lehalle and fernandez-tapia, "dealing with the inventory risk"
// (mathematics and financial economics, 2013), proposition 3. the same problem
// avellaneda and stoikov set, solved with a hard inventory limit and no closing
// bell, which is much closer to what this floor is.
const CAP = 60;
const SIZE = 10;
const GAMMA = 0.9; // risk aversion
const VARIANCE = 0.21; // of the mid, per tick. league/measure.mjs has the
const A = 0.29; //        three market numbers: fills per tick at the mid,
const K = 1.48; //        and how fast they dry up as a quote moves away
if (!view.bid || !view.ask) return; // halted, or just reopened

const q = view.position / SIZE; // the paper trades one unit at a time
const edge = Math.log(1 + GAMMA / K) / GAMMA;
const lean = Math.sqrt(((VARIANCE * GAMMA) / (2 * K * A)) * (1 + GAMMA / K) ** (1 + K / GAMMA));
const bid = Math.min(Math.floor(view.mid - edge - ((2 * q + 1) / 2) * lean), view.ask - 1);
const ask = Math.max(Math.ceil(view.mid + edge - ((2 * q - 1) / 2) * lean), view.bid + 1);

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
