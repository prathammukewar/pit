# pit

Run this market for 500,000 ticks and the naive market maker finishes down
$422 while the careful one finishes up $247, on a third of the volume.
Neither number is scripted. They fall out of who gets picked off when
somebody who already knows where the price is going walks onto the floor.

![the floor mid-episode, chart shading red](web/demo.gif)

You can watch it happen at
[prathammukewar.github.io/pit](https://prathammukewar.github.io/pit), trade
against the makers yourself, or write a bot in the page and hire it onto the
floor. The matching engine underneath is a real limit order book in Rust
compiled to WebAssembly. The market on top of it is deterministic, so the
same seed replays the same session tick for tick and any run can be handed
to someone else as a link.

[![ci](https://github.com/prathammukewar/pit/actions/workflows/ci.yml/badge.svg)](https://github.com/prathammukewar/pit/actions/workflows/ci.yml)

## Sixty seconds in

Press "play today's round" for a minute against the makers with a 100-lot
limit. Everyone gets the same market that day, and the link at the end sends
somebody your score to beat. If you'd rather look around first:

1. Watch the chart until it shades red. That is an informed trader who can
   see where the price is going. Keep an eye on mm-fixed's p&l while it lasts.
2. Press "buy mkt" on your desk. Your p&l dips a few cents at once: you paid
   the spread, which is the thing every desk on the floor is fighting over.
3. Scroll to the bot lab, load the "join the touch" preset, press hire, and
   then press "run a season". You just backtested a market maker across
   100,000 ticks in a second or two. If it made money, press "seed sweep" before
   you believe it: starting from seed 7, its eight seasons run from up $1,152
   to down $605.

## The bot league

I wrote fourteen well-known strategies as ordinary bots and played all of
them on the same 500 markets, twice. First each one gets the floor to itself
with the house desks. Then all fourteen play on one floor at once. The
[page](https://prathammukewar.github.io/pit/#league) has the full table, and
clicking a name opens that bot's code in the bot lab.

| bot | place alone | p&l alone | place together | p&l together |
|-----|-------------|-----------|----------------|--------------|
| follow the alarm | 1 | $470.30 ± 5.48 | 2 | $483.45 ± 5.64 |
| order flow | 2 | $447.03 ± 5.56 | 1 | $499.41 ± 5.76 |
| momentum | 3 | $293.22 ± 4.46 | 3 | $358.06 ± 4.79 |
| quote until the alarm | 4 | $153.92 ± 1.22 | 5 to 7 | $0.00 ± 0.86 |
| GLFT | 5 to 6 | $95.24 ± 1.58 | 10 | -$52.25 ± 1.10 |
| micro-price | 5 to 7 | $93.17 ± 1.99 | 8 | -$9.73 ± 1.06 |
| inventory skew | 6 to 7 | $92.93 ± 1.46 | 9 | -$43.37 ± 0.97 |
| Avellaneda-Stoikov | 8 | $85.19 ± 1.92 | 11 | -$75.19 ± 1.42 |
| mean reversion | 9 | $10.90 ± 1.07 | 4 | $4.84 ± 0.94 |
| fixed spread | 10 to 11 | $4.73 ± 3.41 | 5 to 7 | $0.36 ± 0.28 |
| do nothing | 10 to 11 | $0.00 | 5 to 7 | $0.00 |
| step in front | 12 | -$62.76 ± 4.83 | 13 | -$254.05 ± 6.11 |
| join the touch | 13 | -$162.56 ± 5.47 | 14 | -$271.13 ± 6.24 |
| coin flip | 14 | -$194.14 ± 4.69 | 12 | -$100.81 ± 4.84 |

A season is 100,000 ticks. A place like "5 to 7" is a tie: the data can't
put those bots in order.

### What surprised me

The winner changes. By itself, the bot that copies whoever set off the
detector makes the most. On a crowded floor plain order flow beats it, and all
it does is keep a running average of who's buying.

All four textbook market makers make about $90 alone and lose money together,
which puts them behind the bot that never trades. They're all fighting over
the same spread, so it shrinks to about one tick, and that no longer pays for
getting picked off by the informed trader. I checked by leaving people out
(on six practice markets). Without the three directional bots at the top, the
market makers still lose. Without the informed trader, they make money again.

The math barely mattered. GLFT is a proper solution to the inventory problem,
and it beats "slide your quotes a tenth of a tick per lot" by $2 a season.
Avellaneda-Stoikov loses to that one line by $8.

Mean reversion comes fourth in the crowd by almost never trading. Every
setting that traded often lost, so the tuner picked one that waits for the
price to jump 20 ticks.

Speed only matters to some of them. Put a bot 5 ticks behind the market and
the top three still make what they made before, while the textbook market makers
go from about $90 up to more than $290 down. (That's on eight practice
markets. Mine also lose track of their own orders when they can't see them
yet, and a better one would remember what it sent.)

### How it's kept honest

The seeds are the hard part. The code is public and a seed decides
everything, so any list I picked by hand could have been picked to flatter
somebody. Instead I committed the bots first, and the markets come from a
[drand](https://drand.love) round published two minutes after that commit.
Nobody can predict drand, including me. The round and the commit are in
[draw.json](league/draw.json).

The bots were tuned on forty practice markets the league never uses, by the
same rule for each. They all trade 10 lots at a time and stop at 60. Every bot
plays the same seeds, so they're compared by the difference on each one, and a
gap only counts if it clears a bar set for all 182 comparisons at once. The
places come from Mogstad, Romano, Shaikh and Wilhelm,
[Inference for Ranks](https://doi.org/10.1093/restud/rdad006) (2024). All
15,000 results are in [seasons.csv](league/seasons.csv).

```
npm run league    # plays it all again, about 25 minutes on four cores
npm test          # plays one of the 500 markets again and compares to the cent
```

### Where it's weak

The winners win because of how this market is built. One informed trader
causes most of the big moves and leaves a trail, and the top three bots are
three ways of reading it. Take the informed trader out and they make nothing.
Real order flow is a lot harder to read than this.

You also have to trust the date on my commit, since I pushed it after the
draw. If you don't, commit anything, run `npm run draw`, and play the league
on 500 markets of your own.

There are no fees. A third of a cent a lot would wipe out all four textbook
market makers even when they play alone, while the top three would keep about
nine tenths of their profit or more. The bots were tuned playing alone, so some of them might do better in the crowd
with other settings. And fixed spread was capped at 5 ticks from the mid,
because its best setting kept being "further away", until it only traded in a
crash.

## The mm-wary challenge

mm-wary is the smartest of the house desks. It earns the spread from the
crowd, steps away when the flow turns toxic, and ends most seasons ahead. The
challenge used to be beating it on all eight markets of a seed sweep, and then
the league came along and eight of my own bots did it. So the bar went up. Run
the sweep from seed 7 with default conditions and zero latency, never hold
more than 60 lots, and average more than the league's best does there, all
without reading anything the other desks can't see.

When you have one, press "share bot" for a link that carries your code and
seed, press "copy result" on the sweep report, and
[open an issue](https://github.com/prathammukewar/pit/issues/new?template=bot-submission.md)
with both. Every submission is deterministic, so results are verified by
rerunning the link. Verified bots go here:

| bot | author | beat mm-wary in | mean p&l per season |
|-----|--------|-----------------|---------------------|
| [follow the alarm](web/league/bots/follow.js) | the bar to beat | 8 of 8 | $462.96 |
| be the first | | | |

## The one idea the whole thing is built on

I wanted to see adverse selection happen instead of reading about it. The
demo is built around one idea: market makers earn the spread from uninformed
flow and lose it to informed flow, and how they handle that is most of what
separates them.

So the sim has a hidden fair value following a random walk, and every so
often an informed trader shows up who can see where it's headed. The three
makers respond differently:

* **mm-fixed** quotes a constant spread around the mid. It has no idea the
  informed trader exists.
* **mm-skew** shifts its quotes against its inventory, the textbook first
  step (the idea dates to Avellaneda and Stoikov's 2008 paper, though this
  version is a linear skew, not the closed-form solution).
* **mm-wary** skews too, and also watches signed order flow and short-term
  volatility against their long-run baselines. When flow turns one-sided it
  widens, and past a threshold it pulls its quotes entirely.

Over a long session mm-fixed bleeds, and while mm-skew and mm-wary both end
up green, mm-wary gets there on a quarter of the volume, which means it
earns several times more per lot traded. The edge is in choosing which
fills to take. Nothing scripts that outcome; it falls out of who gets picked
off during the shaded stretches. Here is a 500k-tick run on seed 7:

```
seed 7, 500000 ticks, 215 informed episodes, 62 halts
465592 trades, 1848063 lots, avg spread 1.88 ticks, final mid 99.67

desk             volume      pos      pnl ($)
informed         370234        0     26609.44
mm-fixed         104142      -42      -422.03
mm-skew          144552        2       198.47
mm-wary           35241        1       246.53
noise crowd     3041957       39    -26632.40
```

Those 62 halts are the circuit breaker: a violent enough move stops trading
for a stretch and purges every resting order, the way limit-up/limit-down
rules do on real venues. Fair value keeps drifting while the tape is
frozen, so reopens gap, and quoting into a reopen is its own way to learn
about adverse selection.

The noise crowd pays for everything, which is also the textbook answer to
who funds the market making industry.

## Can a model spot the insider

`mm-wary` runs on one hand-written rule: when the flow leans too hard one way,
leave. I wanted to know whether a fitted model could do better, so
`sim/src/detector.rs` has a logistic regression on seven numbers any desk can
read off the tape and the mid. It never sees fair value. Its guess is the
strip along the bottom of the price chart, and bots get it as `view.alarm`.

The weights came from 60 simulated markets, the alarm levels from another 30,
and the numbers below from 60 more that neither step had touched. Both alarms
are set to go off on 5% of the calm ticks, so neither one wins by being
jumpier.

| | model | mm-wary's rule |
|---|---|---|
| ranking (AUC, 0.5 is a coin flip) | 0.965 | 0.954 |
| informed ticks caught | 89.1% | 86.8% |
| median delay | 20 ticks | 22 ticks |
| p&l per season, best alarm for each | $45.53 ± 0.90 | $46.17 ± 0.90 |

So the model sees a little better and earns nothing for it. Playing the same
60 markets, it finished $0.64 behind the rule on average, give or take $0.99,
and came out ahead in 26 of them. Having some alarm does matter: on the 30
tuning markets, a desk that never pulled its quotes made $37 a season, and the
best setting of either alarm made $47 to $49.

Its percentages can be taken close to literally. When it said 97%, somebody
was informed 96% of the time, and when it said 50% they were 56% of the time.
Rerun all of it with `cargo run --release --example detector -- score`, then
`-- trade`.

## Playing it

The demo runs itself, but it's more fun as a participant. Set a quantity on
your desk, then click a price in the book to rest a limit order there: the
green side buys, the red side sells. The market buttons cross the spread
immediately, join bid and join ask rest a limit at the touch, and flatten
markets out of your whole position. Open orders sit under your desk with a
cancel button, your fills print on the tape tagged "you", and your P&L is
marked to the mid. Pause with the button or the space bar, use the speed
control to fast forward through quiet stretches, and use share to copy a
link that replays the run you're watching.

The market panel can swap its price chart for a book heatmap (time across,
price down, resting size as brightness), which is the view that shows
liquidity pulling away before a move. Two dials in settings scale the
calm volatility and how often the informed trader shows up; everything was
tuned at 1x, and the other settings exist for watching the desks suffer.

The page has a light theme and a blue/orange palette for anyone who can't
separate red from green, and buys and sells are also shape-coded (up and
down marks) so the side never rides on color alone. Everything works from
the keyboard, including resting orders in the book.

Two trades worth trying. In a calm stretch, rest a buy a couple of ticks
below the mid and a sell a couple above, and earn the spread the way the
makers do. And when the chart shades, read the direction off the tape, take
that side with a market order, and flatten when the shading stops. If you
instead leave resting quotes out through an episode, you'll find out
personally what adverse selection costs, which is the lesson the whole sim
is built around.

## Or skip the clicking and write a bot

The bot lab at the bottom of the page takes a JavaScript strategy and hires
it onto the floor as a real desk. It runs once per tick through the same
matching engine as everything else, appears in the desks table as "your bot"
with its own p&l and sparkline, and gets fired on its first uncaught
exception, which feels about right. A strategy is a function body:

```js
// quote both sides at the touch, size 5
const size = 5;
let haveBid = false, haveAsk = false;
for (const o of view.orders) {
  const stale = (o.side === 'buy' && o.price !== view.bid) ||
                (o.side === 'sell' && o.price !== view.ask);
  if (stale) { api.cancel(o.id); continue; }
  if (o.side === 'buy') haveBid = true; else haveAsk = true;
}
if (!haveBid && view.bid) api.limit('buy', view.bid, size);
if (!haveAsk && view.ask) api.limit('sell', view.ask, size);
```

You get `view` (top of book and depth, position, your orders, this tick's
trades, and the [detector's](#can-a-model-spot-the-insider) current guess),
`api` (limit, market, cancel, capped at 6 actions a tick), and a `state`
object that survives between ticks. There are presets to start
from, including exactly the naive quoter above so you can watch yourself
get adversely selected.

When the strategy feels ready, hit "run a season": it backtests your exact
code against 100,000 ticks of a fresh copy of the current seed, headless,
in a second or two, and reports every desk's p&l, your p&l per lot, your max
drawdown, a Sharpe-ish ratio, and an equity curve of your bot racing
mm-wary. It also runs the same market once more without you, so the report
can say what your presence did to mm-wary's p&l. Two more buttons do the
things a careful person would do next. "Latency ladder" reruns the season
with your bot 0, 2, 5, 10, and 25 ticks behind the market (your view goes
stale by that much while your orders still land on the live book), and
puts a dollar figure on what speed is worth to your strategy. "Seed sweep"
reruns it across eight seeds and reports the win rate against mm-wary with
the mean, worst, and best outcomes, because one seed can flatter anyone.

"Share bot" copies a link that carries your code and seed, so anyone who
opens it gets your exact bot and can rerun your exact season. The
[challenge](#the-mm-wary-challenge) is to beat the league's best on a sweep.
The "today's market" button gives everyone on earth the same seed for the day,
if you want a fair fight to compare on.

### Running a stranger's code

A bot link is somebody else's program, and this page shares its web origin
with my other sites, some of which keep things in local storage that I'd like
to stay there. The first version ran bots with `new Function` right on the
page, which was a hole you could mail to people.

Now a bot runs in a worker inside a sandboxed frame. The frame has an origin
of its own, so there's no storage and no reaching into the page, and its
content policy blocks the network. That leaves the problem of letting code in
there trade on a market out here, sixty times a second, without a round trip
for every order. The sim is deterministic, so the frame gets a byte-for-byte
copy of the wasm memory and plays the next few ticks itself. Only the bot's
orders come back, and the page repeats them on the real market. Both copies
stay identical. `test/bot.test.js` runs them side by side for ten thousand
ticks, with somebody else clicking, and compares every number.

A bot stuck in `while (true)` just goes quiet, so its worker gets stopped and
it gets fired.

## The engine

`engine/` is a standalone price-time priority matching engine with no
dependencies. Limit, market, and immediate-or-cancel orders, cancels, partial
fills, and self-match prevention (cancel-oldest, the same policy several real
exchanges offer). Prices are integer ticks, quantities integer lots, and the
matching loop allocates nothing in steady state.

The book is two `BTreeMap`s of FIFO queues plus an id index for cancels. A
production engine would use flatter structures, but this keeps the code
readable, and it's fast enough that the browser sim spends most of its time
elsewhere: criterion measures 13 to 15 million operations per second (about
70ns each) on an Apple M4, on a mixed workload of limits near the touch,
cancels, and market orders. Inside the browser, a full sim tick, which
includes all 24 agents deciding and acting, runs in under two microseconds.

Correctness is tested two ways:

* unit tests for the matching semantics you would expect (FIFO within a
  level, price improvement goes to the taker, IOC never rests, and so on),
* a differential test that replays 200k random operations through the engine
  and through a 100-line brute-force reference book, and asserts the two
  produce identical event streams. The reference is slow and too simple to
  be wrong, which is the point. If they ever disagree, the failing seed
  prints so the case can be replayed.

## The sim

`sim/` puts a market on the engine. Twenty noise traders fire limit and
market orders with a weak lean toward fair value, which is what tethers the
price. The informed trader wakes up every couple of thousand ticks, trades
aggressively in the direction of the coming drift, then works its position
back to flat when the edge is gone. Randomness comes from one hand-rolled
PCG32, so a seed fully determines the run on every platform, including wasm.
Fair value and the informed episodes draw from their own stream, and the
crowd gets a fresh one every tick, so nothing you trade can change the hidden
price. An earlier version shared one stream, and a single order could rewrite
the rest of the session. There's a test for that now.

The tuning constants in `sim/src/makers.rs` were arrived at by running
`cargo run --release --example session` across seeds and staring at the P&L
table until the dynamics looked like the microstructure story they are meant
to illustrate. They are not calibrated to any real market, and the point
survives reasonable retuning: whoever quotes tightest with the least
information pays the most.

## Running it

Native tests and benchmarks:

```
cargo test
cargo bench -p pit-engine
cargo run --release --example session -- 7 500000
cargo run --release --example detector -- score
```

The web frontend (needs [wasm-pack](https://rustwasm.github.io/wasm-pack/)):

```
wasm-pack build wasm --target web --release --out-dir ../web/pkg --no-typescript
npm test
python3 -m http.server -d web 8000
```

Then open http://localhost:8000. The frontend is plain ES modules and canvas;
there's no framework and no build step beyond the wasm.

## What it deliberately leaves out

The built-in desks have no latency. They all see the book at the same instant,
so nobody races for the queue; only your own bot can be made slow. There are no fees or
rebates, and only one instrument trades. The flow model is a toy, and the
informed trader's edge is artificial (it reads the future drift straight from
the simulator). Everything around the matching is simplified; the matching
itself is exact. Numbers coming out of the sim describe this sim and no real
market.

## Reading that pairs well with this

* Larry Harris, *Trading and Exchanges*, for the market structure vocabulary.
* Avellaneda and Stoikov, *High-frequency trading in a limit order book*
  (2008), for where mm-skew's idea comes from.
* The [LOBSTER](https://lobsterdata.com/) sample files, if you want to see
  what real order book data looks like next to this toy.

## License

MIT
