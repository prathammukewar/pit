//! Fit the informed-flow detector, then find out whether it is any good.
//!
//!     cargo run --release --example detector -- fit     # prints the weights
//!     cargo run --release --example detector -- dev     # quick look, tuning seeds only
//!     cargo run --release --example detector -- score   # on unseen seeds
//!     cargo run --release --example detector -- trade   # does it make money?
//!
//! Three separate sets of seeds. Weights come from TRAIN, thresholds from
//! TUNE, and every number worth quoting from TEST. Splitting by seed matters:
//! neighboring ticks look alike, so shuffling rows from one market into both
//! sides of the split would let the model grade its own homework.

use std::ops::Range;

use pit_sim::{Brain, Sim, FEATURES, MAKER_WARY};

const TRAIN: Range<u64> = 1_000..1_060;
const TUNE: Range<u64> = 2_000..2_030;
const TEST: Range<u64> = 3_000..3_060;
const TICKS: u64 = 100_000;
const EVERY: u64 = 7; // one row per this many ticks when fitting
const THREADS: usize = 3;
const DEFAULT: [Brain; 3] = [Brain::Fixed, Brain::Skew, Brain::Wary];

fn main() {
    match std::env::args().nth(1).as_deref() {
        Some("fit") => fit(),
        Some("dev") => dev(),
        Some("score") => score(),
        Some("trade") => trade(),
        _ => eprintln!("usage: detector -- fit | dev | score | trade"),
    }
}

/// Run one job per seed on a few threads and hand the results back in order.
fn per_seed<T: Send>(seeds: Range<u64>, job: impl Fn(u64) -> T + Sync) -> Vec<T> {
    let seeds: Vec<u64> = seeds.collect();
    let job = &job;
    let mut out: Vec<(u64, T)> = std::thread::scope(|s| {
        let workers: Vec<_> = (0..THREADS)
            .map(|k| {
                let mine: Vec<u64> = seeds.iter().copied().skip(k).step_by(THREADS).collect();
                s.spawn(move || mine.into_iter().map(|x| (x, job(x))).collect::<Vec<_>>())
            })
            .collect();
        workers
            .into_iter()
            .flat_map(|w| w.join().expect("worker finished"))
            .collect()
    });
    out.sort_by_key(|(seed, _)| *seed);
    out.into_iter().map(|(_, t)| t).collect()
}

// ---- fitting ---------------------------------------------------------------

fn fit() {
    let rows: Vec<([f64; FEATURES], bool)> = per_seed(TRAIN, |seed| {
        let mut sim = Sim::new(seed);
        let mut rows = Vec::new();
        for t in 0..TICKS {
            sim.step();
            if t % 4096 == 0 {
                sim.take_tape();
                sim.take_series();
            }
            if t > 500 && t % EVERY == 0 && !sim.halted() {
                rows.push((sim.detector_features(), sim.informed_active()));
            }
        }
        rows
    })
    .concat();

    let n = rows.len() as f64;
    let mut mean = [0.0; FEATURES];
    let mut scale = [0.0; FEATURES];
    for (x, _) in &rows {
        for i in 0..FEATURES {
            mean[i] += x[i] / n;
        }
    }
    for (x, _) in &rows {
        for i in 0..FEATURES {
            scale[i] += (x[i] - mean[i]).powi(2) / n;
        }
    }
    for s in &mut scale {
        *s = s.sqrt();
    }

    // Newton's method on the log loss, with a touch of ridge so correlated
    // features can't trade huge weights of opposite sign. Slot 0 is the bias.
    const D: usize = FEATURES + 1;
    let ridge = 1e-4 * n;
    let mut w = [0.0; D];
    for _ in 0..12 {
        let mut grad = [0.0; D];
        let mut hess = [[0.0; D]; D];
        for (x, y) in &rows {
            let z = standardized(x, &mean, &scale);
            let p = sigmoid(dot(&w, &z));
            let miss = p - f64::from(u8::from(*y));
            for i in 0..D {
                grad[i] += miss * z[i];
                for j in 0..=i {
                    hess[i][j] += p * (1.0 - p) * z[i] * z[j];
                }
            }
        }
        for i in 0..D {
            for j in i + 1..D {
                hess[i][j] = hess[j][i];
            }
            if i > 0 {
                grad[i] += ridge * w[i];
                hess[i][i] += ridge;
            }
        }
        let step = solve(hess, grad);
        for i in 0..D {
            w[i] -= step[i];
        }
    }

    let positives = rows.iter().filter(|(_, y)| *y).count() as f64;
    println!(
        "{} rows from {} seeds, {:.1}% informed",
        rows.len(),
        TRAIN.end - TRAIN.start,
        100.0 * positives / n
    );
    println!("const MEAN: [f64; FEATURES] = {mean:.4?};");
    println!("const SCALE: [f64; FEATURES] = {scale:.4?};");
    println!("const WEIGHTS: [f64; FEATURES] = {:.4?};", &w[1..]);
    println!("const BIAS: f64 = {:.4};", w[0]);
}

fn standardized(
    x: &[f64; FEATURES],
    mean: &[f64; FEATURES],
    scale: &[f64; FEATURES],
) -> [f64; FEATURES + 1] {
    let mut z = [1.0; FEATURES + 1];
    for i in 0..FEATURES {
        z[i + 1] = (x[i] - mean[i]) / scale[i];
    }
    z
}

fn dot<const N: usize>(a: &[f64; N], b: &[f64; N]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

fn sigmoid(z: f64) -> f64 {
    1.0 / (1.0 + (-z).exp())
}

/// Gaussian elimination with partial pivoting. Eight by eight, so nothing
/// fancier would earn its keep.
fn solve<const N: usize>(mut a: [[f64; N]; N], mut b: [f64; N]) -> [f64; N] {
    for col in 0..N {
        let pivot = (col..N)
            .max_by(|&i, &j| a[i][col].abs().total_cmp(&a[j][col].abs()))
            .expect("matrix has rows");
        a.swap(col, pivot);
        b.swap(col, pivot);
        for row in col + 1..N {
            let f = a[row][col] / a[col][col];
            for k in col..N {
                a[row][k] -= f * a[col][k];
            }
            b[row] -= f * b[col];
        }
    }
    let mut x = [0.0; N];
    for row in (0..N).rev() {
        let known: f64 = (row + 1..N).map(|k| a[row][k] * x[k]).sum();
        x[row] = (b[row] - known) / a[row][row];
    }
    x
}

// ---- scoring ---------------------------------------------------------------

/// One market, reduced to what the scoring needs: both alarms at every tick
/// that traded, next to the truth.
struct Run {
    model: Vec<f64>,
    rule: Vec<f64>,
    truth: Vec<bool>,
}

fn record(seed: u64) -> Run {
    let mut sim = Sim::new(seed);
    let mut run = Run {
        model: Vec::new(),
        rule: Vec::new(),
        truth: Vec::new(),
    };
    for t in 0..TICKS {
        sim.step();
        if t % 4096 == 0 {
            sim.take_tape();
            sim.take_series();
        }
        if t > 500 && !sim.halted() {
            run.model.push(sim.informed_prob());
            run.rule.push(sim.detector_features()[1]); // what mm-wary watches
            run.truth.push(sim.informed_active());
        }
    }
    run
}

/// For trying out features. It never touches TEST, so it can be run as often
/// as curiosity demands without wearing out the seeds that count.
fn dev() {
    let tune = per_seed(TUNE, record);
    for (name, pick) in alarms() {
        let per: Vec<f64> = tune.iter().map(|r| auc(pick(r), &r.truth)).collect();
        let (m, se) = mean_se(&per);
        println!("{name:<9} AUC {m:.4} +/- {se:.4}");
    }
}

fn score() {
    let tune = per_seed(TUNE, record);
    let test = per_seed(TEST, record);
    println!(
        "{} test markets of {TICKS} ticks, none of them used for fitting\n",
        test.len()
    );

    println!("ranking (AUC: 0.5 is a coin, 1.0 is perfect), mean and standard error by market");
    for (name, pick) in alarms() {
        let per: Vec<f64> = test.iter().map(|r| auc(pick(r), &r.truth)).collect();
        let (m, se) = mean_se(&per);
        println!("  {name:<9} {m:.3} +/- {se:.3}");
    }

    println!("\nboth alarms set to go off on the same share of calm ticks");
    println!(
        "  calm ticks flagged   alarm      informed ticks caught   episodes missed   median delay"
    );
    for target in [0.02, 0.05, 0.10] {
        for (name, pick) in alarms() {
            // The threshold comes from the tuning seeds, so the test rate
            // lands near the target instead of exactly on it.
            let mut calm: Vec<f64> = tune
                .iter()
                .flat_map(|r| {
                    pick(r)
                        .iter()
                        .zip(&r.truth)
                        .filter(|(_, y)| !**y)
                        .map(|(s, _)| *s)
                })
                .collect();
            calm.sort_by(f64::total_cmp);
            let cut = calm[((1.0 - target) * calm.len() as f64) as usize];
            let s = summarize(&test, pick, cut);
            println!(
                "  {:>17.1}%   {name:<9} {:>20.1}% {:>16.1}% {:>11} ticks",
                100.0 * s.false_rate,
                100.0 * s.caught,
                100.0 * s.missed,
                s.delay
            );
        }
    }

    println!("\nwhen the model says X%, how often is it right?");
    println!("  model says      ticks   actually informed");
    let edges = [0.0, 0.02, 0.05, 0.1, 0.2, 0.4, 0.6, 0.8, 0.9, 1.0001];
    for pair in edges.windows(2) {
        let (mut n, mut hits, mut said) = (0u64, 0u64, 0.0);
        for r in &test {
            for (p, y) in r.model.iter().zip(&r.truth) {
                if *p >= pair[0] && *p < pair[1] {
                    n += 1;
                    said += p;
                    hits += u64::from(*y);
                }
            }
        }
        if n > 0 {
            println!(
                "  {:>9.1}% {n:>10} {:>18.1}%",
                100.0 * said / n as f64,
                100.0 * hits as f64 / n as f64
            );
        }
    }
}

type Pick = fn(&Run) -> &Vec<f64>;

fn alarms() -> [(&'static str, Pick); 2] {
    [("model", |r| &r.model), ("mm-wary", |r| &r.rule)]
}

struct Summary {
    false_rate: f64,
    caught: f64,
    missed: f64,
    delay: usize,
}

fn summarize(runs: &[Run], pick: Pick, cut: f64) -> Summary {
    let (mut calm, mut flagged, mut hot, mut caught) = (0u64, 0u64, 0u64, 0u64);
    let mut delays = Vec::new();
    let mut episodes = 0;
    for r in runs {
        let mut began: Option<usize> = None;
        let mut seen = false;
        for (i, (s, y)) in pick(r).iter().zip(&r.truth).enumerate() {
            let alarm = *s > cut;
            if *y {
                hot += 1;
                caught += u64::from(alarm);
                let start = *began.get_or_insert(i);
                if alarm && !seen {
                    seen = true;
                    delays.push(i - start);
                }
            } else {
                calm += 1;
                flagged += u64::from(alarm);
                if began.take().is_some() {
                    episodes += 1;
                }
                seen = false;
            }
        }
        if began.is_some() {
            episodes += 1;
        }
    }
    delays.sort_unstable();
    Summary {
        false_rate: flagged as f64 / calm as f64,
        caught: caught as f64 / hot as f64,
        missed: 1.0 - delays.len() as f64 / episodes as f64,
        delay: delays.get(delays.len() / 2).copied().unwrap_or(0),
    }
}

/// Chance that a random informed tick scores above a random calm one.
fn auc(scores: &[f64], truth: &[bool]) -> f64 {
    let mut order: Vec<usize> = (0..scores.len()).collect();
    order.sort_by(|&a, &b| scores[a].total_cmp(&scores[b]));
    let mut rank_sum = 0.0;
    let mut i = 0;
    while i < order.len() {
        let mut j = i;
        while j < order.len() && scores[order[j]] == scores[order[i]] {
            j += 1;
        }
        let shared = (i + j + 1) as f64 / 2.0; // ties split their ranks
        rank_sum += shared * order[i..j].iter().filter(|&&k| truth[k]).count() as f64;
        i = j;
    }
    let pos = truth.iter().filter(|y| **y).count() as f64;
    let neg = truth.len() as f64 - pos;
    (rank_sum - pos * (pos + 1.0) / 2.0) / (pos * neg)
}

fn mean_se(v: &[f64]) -> (f64, f64) {
    let n = v.len() as f64;
    let m = v.iter().sum::<f64>() / n;
    let var = v.iter().map(|x| (x - m).powi(2)).sum::<f64>() / (n - 1.0);
    (m, (var / n).sqrt())
}

// ---- trading ---------------------------------------------------------------

/// P&L in dollars and lots traded for whoever sits in mm-wary's chair.
fn seat(seed: u64, brain: Brain, pull_at: f64) -> (f64, u64) {
    let mut sim = Sim::with_brains(seed, [DEFAULT[0], DEFAULT[1], brain]);
    sim.makers[2].pull_at = pull_at;
    for t in 0..TICKS {
        sim.step();
        if t % 4096 == 0 {
            sim.take_tape();
            sim.take_series();
        }
    }
    let a = sim.account(MAKER_WARY);
    (sim.pnl(&a) / 100.0, a.volume)
}

fn trade() {
    // Each alarm gets its own best threshold on the tuning seeds. Handing the
    // model a tuned one and leaving mm-wary on a guess would be cheating.
    println!(
        "tuning on {} markets, mean p&l per season",
        TUNE.end - TUNE.start
    );
    let grid = [
        (
            "mm-wary",
            Brain::Wary,
            vec![2.2, 2.6, 3.0, 3.4, 3.8, 4.4, 5.0, 99.0],
        ),
        (
            "learned",
            Brain::Learned,
            vec![0.2, 0.3, 0.45, 0.6, 0.75, 0.85, 0.95, 2.0],
        ),
    ];
    let mut best = Vec::new();
    for (name, brain, cuts) in grid {
        let mut top = (f64::NEG_INFINITY, 0.0);
        for cut in cuts {
            let pnl: Vec<f64> = per_seed(TUNE, |s| seat(s, brain, cut).0);
            let (m, se) = mean_se(&pnl);
            println!("  {name:<8} alarm at {cut:<5} ${m:>7.2} +/- {se:.2}");
            if m > top.0 {
                top = (m, cut);
            }
        }
        best.push((name, brain, top.1));
    }

    println!("\nseeds nobody has seen, {} markets", TEST.end - TEST.start);
    println!("  alarm             p&l per season      lots   cents per lot");
    let mut results = Vec::new();
    for (name, brain, cut) in best {
        let runs = per_seed(TEST, |s| seat(s, brain, cut));
        let pnl: Vec<f64> = runs.iter().map(|r| r.0).collect();
        let lots = runs.iter().map(|r| r.1).sum::<u64>() as f64 / runs.len() as f64;
        let (m, se) = mean_se(&pnl);
        println!(
            "  {name:<8} at {cut:<4} ${m:>7.2} +/- {se:<5.2} {lots:>9.0} {:>11.2}",
            100.0 * m / lots
        );
        results.push(pnl);
    }
    let diff: Vec<f64> = results[1]
        .iter()
        .zip(&results[0])
        .map(|(l, w)| l - w)
        .collect();
    let (m, se) = mean_se(&diff);
    let wins = diff.iter().filter(|d| **d > 0.0).count();
    println!(
        "\n  learned minus mm-wary, same market each time: ${m:.2} +/- {se:.2}, ahead in {wins} of {}",
        diff.len()
    );
}
