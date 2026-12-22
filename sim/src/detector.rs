//! A small fitted model that answers one question: is somebody trading on
//! information right now? It reads the tape and the mid, which is all any
//! desk on the floor gets to see, and never the hidden fair value.
//!
//! It is a logistic regression on seven numbers. The weights at the bottom
//! came out of `cargo run --release --example detector -- fit`, trained on
//! seeds the tests and the README figures never touch.

use std::collections::VecDeque;

pub const FEATURES: usize = 7;

// Decay per tick for the fast, medium, and slow flow averages. The medium
// one is the same average mm-wary watches.
const DECAY: [f64; 3] = [0.10, 0.03, 0.01];
const SHORT: usize = 50;
const LONG: usize = 200;

pub struct Detector {
    signed: [f64; 3], // average of (bought - sold) per tick, by aggressor
    total: f64,       // average of (bought + sold), medium decay
    mids: VecDeque<f64>,
    prob: f64,
}

impl Detector {
    pub fn new() -> Detector {
        Detector {
            signed: [0.0; 3],
            total: 0.0,
            mids: VecDeque::with_capacity(LONG + 1),
            prob: 0.0,
        }
    }

    /// Feed one tick of public information: lots bought and sold by
    /// aggressors, and where the mid ended up.
    pub fn observe(&mut self, bought: f64, sold: f64, mid: f64) {
        for (avg, k) in self.signed.iter_mut().zip(DECAY) {
            *avg += k * (bought - sold - *avg);
        }
        self.total += DECAY[1] * (bought + sold - self.total);
        self.mids.push_back(mid);
        if self.mids.len() > LONG {
            self.mids.pop_front();
        }
        let x = self.features();
        let mut z = BIAS;
        for i in 0..FEATURES {
            z += WEIGHTS[i] * (x[i] - MEAN[i]) / SCALE[i];
        }
        self.prob = 1.0 / (1.0 + (-z).exp());
    }

    /// Everything is folded onto the direction of the flow, so buying ahead
    /// of a rise and selling ahead of a fall look the same to the model.
    pub fn features(&self) -> [f64; FEATURES] {
        let [fast, medium, slow] = self.signed;
        let dir = if medium >= 0.0 { 1.0 } else { -1.0 };
        let now = self.mids.back().copied().unwrap_or(0.0);
        let ago = |n: usize| {
            let i = self.mids.len().saturating_sub(n);
            self.mids.get(i).copied().unwrap_or(now)
        };
        [
            dir * fast,
            dir * medium,
            dir * slow,
            dir * medium / (self.total + 0.5), // how one-sided, zero to one
            self.total,
            dir * (now - ago(SHORT)),
            dir * (now - ago(LONG)),
        ]
    }

    /// Estimated chance that an informed trader is active.
    pub fn prob(&self) -> f64 {
        self.prob
    }
}

impl Default for Detector {
    fn default() -> Self {
        Detector::new()
    }
}

const MEAN: [f64; FEATURES] = [1.3587, 1.1117, 0.7352, 0.2291, 3.7316, 0.7222, 0.7877];
const SCALE: [f64; FEATURES] = [1.7382, 1.3119, 1.1302, 0.1919, 1.2798, 2.7111, 6.2246];
const WEIGHTS: [f64; FEATURES] = [-0.2014, 2.2593, -0.9092, 0.4916, 1.1244, -0.3488, 0.6420];
const BIAS: f64 = -3.9707;
