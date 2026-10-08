class AuthoritativeTimer {
  constructor() {
    this.intervalId = null;
    this.durationSec = 0;
    this.startedAt = null;
    this.endsAt = null;
    this.remainingSec = 0;
    this.isRunning = false;
    this.isPaused = false;
    this.pausedRemainingSec = 0;
    this.onTickCallback = null;
    this.onTimeoutCallback = null;
  }

  start(durationSec, onTick, onTimeout) {
    this.stop();

    this.durationSec = durationSec;
    this.remainingSec = durationSec;
    this.startedAt = Date.now();
    this.endsAt = this.startedAt + durationSec * 1000;
    this.isRunning = true;
    this.isPaused = false;
    this.onTickCallback = onTick;
    this.onTimeoutCallback = onTimeout;

    // Immediately trigger tick 0
    if (this.onTickCallback) {
      this.onTickCallback({
        remainingSec: this.remainingSec,
        durationSec: this.durationSec,
        endsAt: this.endsAt
      });
    }

    this.intervalId = setInterval(() => {
      if (!this.isRunning || this.isPaused) return;

      const now = Date.now();
      const diffMs = this.endsAt - now;
      const remaining = Math.max(0, Math.ceil(diffMs / 1000));
      this.remainingSec = remaining;

      if (this.onTickCallback) {
        this.onTickCallback({
          remainingSec: this.remainingSec,
          durationSec: this.durationSec,
          endsAt: this.endsAt
        });
      }

      if (now >= this.endsAt) {
        this.stop();
        if (this.onTimeoutCallback) {
          this.onTimeoutCallback();
        }
      }
    }, 250); // fast 250ms polling for sharp cutoff
  }

  pause() {
    if (!this.isRunning || this.isPaused) return false;
    this.isPaused = true;
    const now = Date.now();
    this.pausedRemainingSec = Math.max(0, (this.endsAt - now) / 1000);
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    return true;
  }

  resume() {
    if (!this.isRunning || !this.isPaused) return false;
    const remainingSec = Math.max(1, Math.ceil(this.pausedRemainingSec));
    this.start(remainingSec, this.onTickCallback, this.onTimeoutCallback);
    return true;
  }

  stop() {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.isRunning = false;
    this.isPaused = false;
  }

  getRemainingSeconds() {
    if (!this.isRunning) return 0;
    if (this.isPaused) return Math.ceil(this.pausedRemainingSec);
    const diff = Math.max(0, Math.ceil((this.endsAt - Date.now()) / 1000));
    return diff;
  }

  getState() {
    return {
      isRunning: this.isRunning,
      isPaused: this.isPaused,
      remainingSec: this.getRemainingSeconds(),
      durationSec: this.durationSec,
      endsAt: this.endsAt
    };
  }
}

export default AuthoritativeTimer;
