// sit at the best bid and the best ask, whatever they are. no opinion about
// the price, no lean against inventory, just a place in the queue.
const CAP = 60;
const SIZE = 10;
if (!view.bid || !view.ask) return; // halted, or just reopened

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
quote('buy', view.bid, CAP - view.position);
quote('sell', view.ask, CAP + view.position);
