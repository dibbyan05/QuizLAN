/**
 * QuizLAN Sound Synthesizer Engine
 * 100% Offline using pure Web Audio API. Zero external audio downloads.
 */
class QuizAudioEngine {
  constructor() {
    this.ctx = null;
    this.muted = localStorage.getItem('quizlan_muted') === 'true';
  }

  init() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        this.ctx = new AudioContextClass();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    localStorage.setItem('quizlan_muted', this.muted);
    return this.muted;
  }

  isMuted() {
    return this.muted;
  }

  playTone(freq, type = 'sine', duration = 0.1, gainVal = 0.15, pitchDrop = 0) {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;

    try {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
      if (pitchDrop !== 0) {
        osc.frequency.exponentialRampToValueAtTime(
          Math.max(20, freq + pitchDrop),
          this.ctx.currentTime + duration
        );
      }

      gain.gain.setValueAtTime(gainVal, this.ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + duration);

      osc.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start();
      osc.stop(this.ctx.currentTime + duration);
    } catch (e) {
      console.warn('Audio play error:', e);
    }
  }

  playTick() {
    this.playTone(880, 'sine', 0.05, 0.08);
  }

  playUrgentTick() {
    this.playTone(1200, 'triangle', 0.08, 0.15);
  }

  playLock() {
    this.playTone(320, 'sawtooth', 0.25, 0.2, -180);
  }

  playCorrect() {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;

    const notes = [523.25, 659.25, 783.99]; // C5, E5, G5
    notes.forEach((freq, idx) => {
      setTimeout(() => {
        this.playTone(freq, 'sine', 0.18, 0.15);
      }, idx * 70);
    });
  }

  playWrong() {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;

    this.playTone(180, 'square', 0.22, 0.12, -50);
    setTimeout(() => {
      this.playTone(140, 'square', 0.25, 0.12, -40);
    }, 120);
  }

  playFanfare() {
    if (this.muted) return;
    this.init();
    if (!this.ctx) return;

    const notes = [
      { f: 523.25, d: 100 },
      { f: 659.25, d: 100 },
      { f: 783.99, d: 100 },
      { f: 1046.50, d: 350 }
    ];

    let delay = 0;
    notes.forEach((n) => {
      setTimeout(() => {
        this.playTone(n.f, 'triangle', n.d / 1000, 0.2);
      }, delay);
      delay += n.d + 30;
    });
  }

  playSubmit() {
    this.playTone(660, 'sine', 0.08, 0.12);
  }
}

// Global Audio instance
window.quizAudio = new QuizAudioEngine();
