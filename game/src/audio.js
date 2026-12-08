// Synthesised sound effects with the Web Audio API — no audio files, so the game
// stays self-contained. Everything starts from a user gesture (the first key
// press or click), which is also what browsers require for audio.

export function createAudio() {
  let context = null;
  let master = null;
  let muted = false;

  function ensure() {
    if (context) {
      if (context.state === 'suspended') void context.resume();
      return true;
    }
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return false;
      context = new AudioContext();
      master = context.createGain();
      master.gain.value = 0.5;
      master.connect(context.destination);
      return true;
    } catch {
      return false;
    }
  }

  /** A short filtered-noise burst (crowd, grass, whistle air). */
  function noiseBurst(when, duration, filterFreq, gainValue, type = 'bandpass') {
    const length = Math.max(1, Math.floor(context.sampleRate * duration));
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) data[i] = Math.random() * 2 - 1;
    const source = context.createBufferSource();
    source.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = filterFreq;
    const gain = context.createGain();
    gain.gain.setValueAtTime(gainValue, when);
    gain.gain.exponentialRampToValueAtTime(0.001, when + duration);
    source.connect(filter).connect(gain).connect(master);
    source.start(when);
    source.stop(when + duration);
  }

  /** A sine tone that slides from one frequency to another. */
  function tone(when, fromFreq, toFreq, duration, gainValue, type = 'sine') {
    const osc = context.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(fromFreq, when);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, toFreq), when + duration);
    const gain = context.createGain();
    gain.gain.setValueAtTime(gainValue, when);
    gain.gain.exponentialRampToValueAtTime(0.001, when + duration);
    osc.connect(gain).connect(master);
    osc.start(when);
    osc.stop(when + duration + 0.02);
  }

  return {
    unlock() {
      ensure();
    },
    toggleMute() {
      muted = !muted;
      if (master) master.gain.value = muted ? 0 : 0.5;
      return muted;
    },
    get muted() {
      return muted;
    },
    /** Boot kick: low thump plus a grass tick. */
    kick(power = 0.6) {
      if (!ensure() || muted) return;
      const now = context.currentTime;
      tone(now, 160, 48, 0.14, 0.5 + 0.4 * power);
      noiseBurst(now, 0.06, 900, 0.18, 'highpass');
    },
    /** Short pass tick. */
    pass() {
      if (!ensure() || muted) return;
      const now = context.currentTime;
      tone(now, 320, 190, 0.07, 0.22, 'triangle');
    },
    /** Ball bouncing on the turf. */
    bounce() {
      if (!ensure() || muted) return;
      const now = context.currentTime;
      tone(now, 220, 120, 0.05, 0.12, 'triangle');
    },
    /** Referee whistle: `blasts` short peeps, or one long blast. */
    whistle(blasts = 1) {
      if (!ensure() || muted) return;
      const now = context.currentTime;
      const peep = (start, length) => {
        const osc = context.createOscillator();
        osc.type = 'square';
        osc.frequency.value = 2350;
        const lfo = context.createOscillator();
        lfo.frequency.value = 28;
        const lfoGain = context.createGain();
        lfoGain.gain.value = 90;
        lfo.connect(lfoGain).connect(osc.frequency);
        const gain = context.createGain();
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.16, start + 0.02);
        gain.gain.setValueAtTime(0.16, start + length - 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
        osc.connect(gain).connect(master);
        osc.start(start);
        osc.stop(start + length + 0.02);
        lfo.start(start);
        lfo.stop(start + length + 0.02);
      };
      if (blasts === 1) peep(now, 0.5);
      else {
        peep(now, 0.18);
        peep(now + 0.24, 0.18);
        peep(now + 0.48, 0.55);
      }
    },
    /** Crowd roar: noise that swells and fades over about two seconds. */
    cheer() {
      if (!ensure() || muted) return;
      const now = context.currentTime;
      noiseBurst(now, 1.8, 700, 0.5, 'bandpass');
      noiseBurst(now + 0.1, 1.4, 1400, 0.25, 'highpass');
    },
    /** Small crowd "oooh" when a shot is saved. */
    groan() {
      if (!ensure() || muted) return;
      const now = context.currentTime;
      noiseBurst(now, 0.9, 420, 0.3, 'bandpass');
    },
    /** UI click. */
    click() {
      if (!ensure() || muted) return;
      const now = context.currentTime;
      tone(now, 660, 520, 0.06, 0.18, 'triangle');
    },
  };
}
