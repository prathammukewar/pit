// when the spread is wide, better everybody else by one tick and be first in
// line. when it isn't, join the queue like a normal person.
const CAP = 60;
const SIZE = 10;
const GAP = 3; // how wide the spread has to be before stepping in
if (!view.bid || !view.ask) return; // halted, or just reopened

// the best price that isn't ours, or we'd spend the day outbidding ourselves
const others = (levels, side) => {
  for (const level of levels) {
    const mine = view.orders.reduce((n, o) => n + (o.side === side && o.price === level.price ? o.qty : 0), 0);
    if (level.qty > mine) return level.price;
  }
  return 0;
};
const theirBid = others(view.depth.bids, 'buy');
const theirAsk = others(view.depth.asks, 'sell');
if (!theirBid || !theirAsk) return;
const step = theirAsk - theirBid >= GAP ? 1 : 0;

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
quote('buy', theirBid + step, CAP - view.position);
quote('sell', theirAsk - step, CAP + view.position);
