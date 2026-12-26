// ten lots bid and ninety offered means the next move is probably down, so
// quote around a mid weighted by the size on each side. this is the weighted
// mid that stoikov's "the micro-price" (quantitative finance, 2018) starts from
// and improves on.
const CAP = 60;
const SIZE = 10;
const HALF = 0.5; // ticks from the center to each quote
const SKEW = 0.12; // ticks of slide per lot held
if (!view.bid || !view.ask) return; // halted, or just reopened

// our own orders say nothing about where the price is going
const others = (level, side) =>
  view.orders.reduce((n, o) => n - (o.side === side && o.price === level.price ? o.qty : 0), level.qty);
const bidQty = others(view.depth.bids[0], 'buy');
const askQty = others(view.depth.asks[0], 'sell');
const lean = bidQty + askQty > 0 ? bidQty / (bidQty + askQty) : 0.5;

const center = view.bid + (view.ask - view.bid) * lean - view.position * SKEW;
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
