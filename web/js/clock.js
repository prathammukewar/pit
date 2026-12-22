// Turns wall-clock time into simulation ticks. Counting animation frames
// instead would run the market twice as fast on a 120 Hz screen.
export class Clock {
  constructor() {
    this.last = 0;
    this.owed = 0;
  }

  /// How many ticks have come due since the last call. A long gap (a hidden
  /// tab, a pause) counts as a tenth of a second, so nothing lurches forward.
  due(now, perSecond) {
    const dt = this.last ? Math.min(now - this.last, 100) : 0;
    this.last = now;
    this.owed += (dt * perSecond) / 1000;
    const n = Math.floor(this.owed);
    this.owed -= n;
    return n;
  }
}
