// All of the game's sound, made in code with the Web Audio API: no audio files.
//
// KF.Audio is safe to call from anywhere at any time. Until unlock() has run
// inside a user gesture (browsers won't start audio before one), and in
// browsers without Web Audio, every method does nothing.
//
//   play(name, opts)      one-shot effect; names are listed in KF.Audio.SOUNDS
//   setLoop(name, on)     sustained effect (the rocket fist in flight)
//   music(track)          'title', 'fight', 'final' (the fight theme pushed harder) or null
//   setPaused(bool)       pause menu: music ducks and goes muffled, effects go quiet
//   setMuted(bool)        master mute, remembered between visits
//
// Mix: music, effects and UI each have a bus into the master gain, then a
// limiter, so a kick landing over the chorus can't clip.
// Wrapped in a function so the helpers below don't become globals.
(() => {
const MIX = { master: 0.8, music: 0.42, sfx: 0.9, ui: 0.8 };
const PAUSED_MUSIC = 0.4;     // music level while paused, relative to MIX.music
const MUFFLED = 520;          // Hz: the lowpass on the music while paused
const OPEN = 18000;
const LOOKAHEAD = 0.15;       // seconds of music scheduled ahead of the clock
const PUMP_MS = 25;           // how often the sequencer tops that up
const FADE = 0.4;             // crossfade between tracks, seconds
const MAX_SOURCES = 70;       // above this many live sources, minor sounds are skipped
const STORAGE_KEY = 'kf.muted';
const RENDER_RATE = 44100;

const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// --- Synthesis helpers -------------------------------------------------------
// A Kit builds short-lived node chains on any BaseAudioContext (live or
// offline). Every source gets a stop time, and its chain is disconnected when
// it ends, so a long session doesn't pile up nodes.
class Kit {
  constructor(ctx, random = Math.random) {
    this.ctx = ctx;
    this.random = random;
    this.live = 0;        // sources started and not yet ended
    this.group = null;    // the one-shot being built: its sources share an output node
    this.noise_ = null;
  }

  // x, give or take `pct` (so repeated sounds aren't identical).
  vary(x, pct = 0.08) {
    return x * (1 + (this.random() * 2 - 1) * pct);
  }

  get noiseBuffer() {
    if (!this.noise_) {
      const { ctx } = this;
      this.noise_ = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = this.noise_.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = this.random() * 2 - 1;
    }
    return this.noise_;
  }

  // Start a source, and tidy up after it: `tail` is the node to unhook.
  run(src, t, stopAt, tail, offset) {
    const group = this.group;
    this.live++;
    if (group) group.pending++;
    src.onended = () => {
      this.live--;
      if (tail) tail.disconnect();
      if (group && --group.pending === 0) group.node.disconnect();
    };
    if (offset === undefined) src.start(t);
    else src.start(t, offset);
    if (stopAt !== undefined) src.stop(stopAt);
  }

  // Attack, then either an exponential decay to silence at `dur`, or (hold)
  // full level until a short release that ends at `dur`.
  envelope(param, t, peak, { attack = 0.003, dur, hold = false, release = 0.04 }) {
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(peak, t + attack);
    if (hold) {
      param.setValueAtTime(peak, Math.max(t + attack, t + dur - release));
      param.linearRampToValueAtTime(0, t + dur);
    } else {
      param.exponentialRampToValueAtTime(peak * 0.001, t + dur);
    }
  }

  // Oscillators → optional filter → envelope → out.
  // oscs: [{ type, f, f1 (glide to), glide (seconds), detune, gain }]
  // filter: { type, f, f1, q }
  synth(out, t, { oscs, filter, dur, gain = 0.3, attack, hold, release }) {
    const { ctx } = this;
    const amp = ctx.createGain();
    this.envelope(amp.gain, t, gain, { attack, dur, hold, release });
    amp.connect(out);
    const into = filter ? this.filter(filter, t, dur, amp) : amp;
    oscs.forEach((o, i) => {
      const osc = ctx.createOscillator();
      osc.type = o.type || 'sine';
      osc.frequency.setValueAtTime(o.f, t);
      if (o.f1) osc.frequency.exponentialRampToValueAtTime(o.f1, t + (o.glide || dur));
      if (o.detune) osc.detune.value = o.detune;
      let node = osc;
      if (o.gain !== undefined && o.gain !== 1) {
        node = ctx.createGain();
        node.gain.value = o.gain;
        osc.connect(node);
      }
      node.connect(into);
      this.run(osc, t, t + dur + 0.03, i === oscs.length - 1 ? amp : null);
    });
  }

  // One oscillator, no filter.
  tone(out, t, { type, f, f1, glide, detune, ...rest }) {
    this.synth(out, t, { oscs: [{ type, f, f1, glide, detune }], ...rest });
  }

  // Filtered white noise with the same envelope options.
  noise(out, t, { filter = 'bandpass', f = 1000, f1, q = 1, dur, gain = 0.3, attack, hold, release }) {
    const { ctx } = this;
    const amp = ctx.createGain();
    this.envelope(amp.gain, t, gain, { attack, dur, hold, release });
    amp.connect(out);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    src.connect(this.filter({ type: filter, f, f1, q }, t, dur, amp));
    // Start somewhere random in the buffer so two bursts never match.
    this.run(src, t, t + dur + 0.03, amp, this.random() * 1.5);
  }

  filter({ type = 'lowpass', f, f1, q = 1 }, t, dur, to) {
    const node = this.ctx.createBiquadFilter();
    node.type = type;
    node.frequency.setValueAtTime(f, t);
    if (f1) node.frequency.exponentialRampToValueAtTime(f1, t + dur);
    node.Q.value = q;
    node.connect(to);
    return node;
  }

  // Electric crackle: bright noise chopped into random spikes. `rise` makes
  // it build (a charge-up) rather than die away.
  crackle(out, t, { dur, gain = 0.3, f = 4800, rise = false }) {
    const { ctx } = this;
    const n = Math.max(4, Math.ceil(dur * 500));
    const curve = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const level = rise ? (i + 1) / n : 1 - i / n;
      curve[i] = this.random() < 0.4 ? gain * level * (0.4 + 0.6 * this.random()) : gain * level * 0.04;
    }
    curve[n - 1] = 0;
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, t);
    amp.gain.setValueCurveAtTime(curve, t, dur);
    amp.connect(out);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    src.connect(this.filter({ type: 'bandpass', f, q: 0.6 }, t, dur, amp));
    this.run(src, t, t + dur + 0.03, amp, this.random() * 1.5);
  }

  // Struck metal: partials that aren't whole multiples, higher ones dying sooner.
  bell(out, t, { f, dur, gain = 0.3, ratios = [1, 2.76, 5.4, 8.93] }) {
    ratios.forEach((ratio, i) => {
      this.tone(out, t, { f: f * ratio, dur: dur / (1 + i * 0.7), gain: gain / (1 + i * 1.2), attack: 0.002 });
    });
  }

  // A stage position (-1 left … 1 right) as a panner node, or null when the
  // browser has none or there's nothing to pan. Kept narrow: the stage is one screen.
  panner(pan) {
    if (!pan || !this.ctx.createStereoPanner) return null;
    const node = this.ctx.createStereoPanner();
    node.pan.value = clamp(pan, -1, 1) * 0.6;
    return node;
  }

  // Everything built by `make` goes through one gain (and panner), which is
  // unhooked from `dest` once the last of its sources has ended.
  oneShot(dest, { pan, power = 1 }, make) {
    const node = this.ctx.createGain();
    node.gain.value = power;
    const panner = this.panner(pan);
    if (panner) {
      node.connect(panner);
      panner.connect(dest);
    } else {
      node.connect(dest);
    }
    const group = (this.group = { pending: 0, node: panner || node });
    try {
      make(node);
    } finally {
      this.group = null;
      if (group.pending === 0) group.node.disconnect();
    }
  }
}

// --- Drums and instruments (shared by the music and a few effects) ----------

const DRUMS = {
  kick(k, out, t, gain) {
    k.tone(out, t, { f: 150, f1: 44, glide: 0.09, dur: 0.22, gain: 0.9 * gain, attack: 0.001 });
    k.noise(out, t, { filter: 'lowpass', f: 2500, dur: 0.02, gain: 0.25 * gain, attack: 0.001 });
  },
  snare(k, out, t, gain) {
    k.noise(out, t, { f: 1900, q: 0.7, dur: 0.16, gain: 0.55 * gain, attack: 0.001 });
    k.tone(out, t, { type: 'triangle', f: 210, f1: 150, dur: 0.09, gain: 0.35 * gain, attack: 0.001 });
  },
  hat(k, out, t, gain) {
    k.noise(out, t, { filter: 'highpass', f: 7500, dur: 0.045, gain: 0.22 * gain, attack: 0.001 });
  },
  crash(k, out, t, gain) {
    k.noise(out, t, { filter: 'highpass', f: 5200, dur: 0.9, gain: 0.3 * gain, attack: 0.002 });
    k.noise(out, t, { f: 3400, q: 0.5, dur: 0.4, gain: 0.15 * gain, attack: 0.002 });
  },
  // A big skin drum: a low sine that drops, plus the slap of the stick.
  taiko(k, out, t, gain) {
    k.tone(out, t, { f: 118, f1: 52, glide: 0.18, dur: 0.6, gain: 0.85 * gain, attack: 0.002 });
    k.tone(out, t, { type: 'triangle', f: 176, f1: 90, glide: 0.1, dur: 0.22, gain: 0.25 * gain, attack: 0.002 });
    k.noise(out, t, { filter: 'lowpass', f: 900, f1: 250, dur: 0.07, gain: 0.35 * gain, attack: 0.001 });
  },
  click(k, out, t, gain) {
    k.tone(out, t, { f: 1250, f1: 1000, dur: 0.05, gain: 0.3 * gain, attack: 0.001 });
    k.tone(out, t, { type: 'triangle', f: 640, dur: 0.03, gain: 0.15 * gain, attack: 0.001 });
  },
  shaker(k, out, t, gain) {
    k.noise(out, t, { filter: 'highpass', f: 6000, dur: 0.06, gain: 0.12 * gain, attack: 0.012 });
  },
};

// (k, out, t, midi note, seconds, gain)
const INSTRUMENTS = {
  // The fight theme's lead: a square and a slightly sharp saw, rounded off.
  lead(k, out, t, midi, dur, gain) {
    const f = hz(midi);
    k.synth(out, t, {
      oscs: [{ type: 'square', f, gain: 0.55 }, { type: 'sawtooth', f, detune: 9, gain: 0.45 }],
      filter: { type: 'lowpass', f: 3400, f1: 2200, q: 1 },
      dur: Math.max(0.06, dur * 0.94), gain, attack: 0.006, hold: true, release: 0.05,
    });
  },
  arp(k, out, t, midi, dur, gain) {
    const f = hz(midi);
    k.synth(out, t, {
      oscs: [{ type: 'triangle', f }, { type: 'square', f, gain: 0.18 }],
      dur: 0.16, gain, attack: 0.003,
    });
  },
  bass(k, out, t, midi, dur, gain) {
    const f = hz(midi);
    k.synth(out, t, {
      oscs: [{ type: 'sawtooth', f, gain: 0.7 }, { type: 'sine', f, gain: 0.8 }],
      filter: { type: 'lowpass', f: 900, f1: 240, q: 2.5 },
      dur: Math.max(0.1, dur), gain, attack: 0.004,
    });
  },
  // Plucked string, a little sharp at the pick and ringing on past its step.
  koto(k, out, t, midi, dur, gain) {
    const f = hz(midi);
    k.synth(out, t, {
      oscs: [
        { type: 'triangle', f: f * 1.014, f1: f, glide: 0.04 },
        { type: 'sine', f: f * 2, gain: 0.3 },
        { type: 'sine', f: f * 3.01, gain: 0.1 },
      ],
      dur: Math.max(0.9, dur + 0.5), gain, attack: 0.002,
    });
    k.noise(out, t, { f: 2600, q: 1.5, dur: 0.015, gain: gain * 0.5, attack: 0.001 });
  },
  // Breathy sine with a slow vibrato.
  flute(k, out, t, midi, dur, gain) {
    const { ctx } = k;
    const f = hz(midi);
    const amp = ctx.createGain();
    k.envelope(amp.gain, t, gain, { attack: 0.09, dur, hold: true, release: 0.14 });
    amp.connect(out);
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(f, t);
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 5.2;
    const depth = ctx.createGain();
    depth.gain.value = f * 0.007;
    lfo.connect(depth);
    depth.connect(osc.frequency);
    osc.connect(amp);
    k.run(lfo, t, t + dur + 0.03, depth);
    k.run(osc, t, t + dur + 0.03, amp);
    k.tone(out, t, { f: f * 2, dur, gain: gain * 0.14, attack: 0.09, hold: true, release: 0.14 });
    k.noise(out, t, { f: f * 2, q: 3, dur, gain: gain * 0.35, attack: 0.05, hold: true, release: 0.14 });
  },
  pad(k, out, t, midi, dur, gain) {
    const f = hz(midi);
    k.synth(out, t, {
      oscs: [{ type: 'sawtooth', f, detune: -7 }, { type: 'sawtooth', f, detune: 7 }],
      filter: { type: 'lowpass', f: 650, q: 0.5 },
      dur: dur + 0.5, gain, attack: 0.5, hold: true, release: 0.7,
    });
  },
  sub(k, out, t, midi, dur, gain) {
    k.tone(out, t, { f: hz(midi), dur: Math.max(0.3, dur), gain, attack: 0.012 });
  },
};

// A run of instrument notes for the jingles: [seconds from t, midi, seconds long].
function phrase(k, out, t, inst, gain, notes) {
  for (const [at, midi, dur] of notes) INSTRUMENTS[inst](k, out, t + at, midi, dur, gain);
}

// --- Effects ------------------------------------------------------------------
// make(k, out, t, opts) builds the sound at time t. `bus` is 'sfx' unless
// given; `gap` is the shortest time before the same sound may fire again
// (so a trade doesn't stack two identical hits); `low` marks sounds that are
// dropped first when a lot is playing; `duck` dips the music for that long.

// Robot body noises: a metal plate being struck.
function clank(k, out, t, f, gain, dur = 0.22) {
  k.bell(out, t, { f, dur, gain, ratios: [1, 1.51, 2.76, 4.07] });
  k.noise(out, t, { f: f * 3.2, q: 4, dur: 0.05, gain: gain * 0.8, attack: 0.001 });
}

const SOUNDS = {
  // Movement
  step: {
    gap: 0.09, low: true,
    make(k, out, t, o) {
      if (o.who === 'robot') {
        // A light metal foot and the little servo that moved it.
        clank(k, out, t, k.vary(1250, 0.1), 0.045, 0.07);
        k.tone(out, t, { type: 'sawtooth', f: k.vary(260), f1: 380, dur: 0.06, gain: 0.018 });
        k.tone(out, t, { f: 96, f1: 60, dur: 0.05, gain: 0.07 });
      } else if (o.who === 'hana') {
        // A smaller paw, quicker and higher, with less weight behind it.
        k.noise(out, t, { filter: 'lowpass', f: k.vary(900, 0.15), f1: 340, dur: 0.055, gain: 0.17, attack: 0.003 });
        k.noise(out, t, { f: k.vary(1700, 0.1), q: 1, dur: 0.028, gain: 0.05, attack: 0.003 });
        k.tone(out, t, { f: k.vary(150), f1: 92, dur: 0.05, gain: 0.08, attack: 0.003 });
      } else {
        // A padded paw: a soft pat with no click. The pat is what a phone
        // speaker plays; the thump under it needs real speakers.
        k.noise(out, t, { filter: 'lowpass', f: k.vary(620, 0.15), f1: 220, dur: 0.08, gain: 0.2, attack: 0.004 });
        k.noise(out, t, { f: k.vary(1100, 0.1), q: 1, dur: 0.035, gain: 0.05, attack: 0.004 });
        k.tone(out, t, { f: k.vary(104), f1: 62, dur: 0.07, gain: 0.12, attack: 0.004 });
      }
    },
  },
  jump: {
    low: true,
    make(k, out, t, o) {
      k.noise(out, t, { f: 450, f1: 1700, q: 1.2, dur: 0.17, gain: 0.36, attack: 0.02 });
      k.tone(out, t, { f: k.vary(190), f1: 430, dur: 0.13, gain: 0.16, attack: 0.01 });
      if (o.who === 'robot') k.tone(out, t, { type: 'sawtooth', f: 210, f1: 560, dur: 0.14, gain: 0.03 });
      if (o.who === 'hana') k.tone(out, t, { type: 'triangle', f: 520, f1: 980, dur: 0.1, gain: 0.05, attack: 0.01 });
    },
  },
  land: {
    low: true,
    make(k, out, t, o) {
      k.tone(out, t, { f: k.vary(125), f1: 50, dur: 0.14, gain: 0.34, attack: 0.002 });
      k.noise(out, t, { filter: 'lowpass', f: 900, f1: 250, dur: 0.09, gain: 0.24, attack: 0.002 });
      if (o.who === 'robot') clank(k, out, t, k.vary(820, 0.1), 0.09, 0.12);
    },
  },

  // Attacks
  swing: {
    low: true,
    make(k, out, t, o) {
      const heavy = !!o.heavy;
      const f = k.vary(heavy ? 420 : 700, 0.12);
      k.noise(out, t, {
        f, f1: f * (heavy ? 3.6 : 3.2), q: 1.2, dur: heavy ? 0.19 : 0.12, gain: heavy ? 0.7 : 0.5, attack: heavy ? 0.05 : 0.03,
      });
    },
  },
  hit: {
    make(k, out, t, o) {
      const heavy = !!o.heavy;
      const size = heavy ? 1.25 : 1;
      // The thud of the body and the smack of the contact.
      k.tone(out, t, { f: k.vary(heavy ? 165 : 200), f1: heavy ? 46 : 62, dur: 0.15 * size, gain: 0.46 * size, attack: 0.001 });
      if (heavy) k.noise(out, t, { filter: 'lowpass', f: 700, f1: 160, dur: 0.2, gain: 0.26, attack: 0.002 });
      if (o.who === 'robot') {
        // Metal: a brighter smack and a plate that rings on.
        k.noise(out, t, { f: k.vary(heavy ? 1500 : 2100, 0.12), q: 0.8, dur: 0.07 * size, gain: 0.3 * size, attack: 0.001 });
        clank(k, out, t, k.vary(heavy ? 520 : 690, 0.06), heavy ? 0.26 : 0.2, heavy ? 0.4 : 0.3);
      } else {
        // Fur and muscle: duller, all in the low end.
        k.noise(out, t, { filter: 'lowpass', f: k.vary(heavy ? 900 : 1200, 0.12), f1: 300, dur: 0.08 * size, gain: 0.4 * size, attack: 0.001 });
        k.noise(out, t, { f: k.vary(1300, 0.1), q: 0.8, dur: 0.05 * size, gain: 0.16 * size, attack: 0.001 });
        k.tone(out, t, { f: k.vary(120), f1: 70, dur: 0.13 * size, gain: 0.22 * size, attack: 0.002 });
      }
    },
  },
  // A guard taking it: short, tight and high, with no body behind it.
  block: {
    make(k, out, t) {
      const f = k.vary(980, 0.06);
      k.noise(out, t, { f: 3600, q: 3, dur: 0.04, gain: 0.42, attack: 0.001 });
      k.tone(out, t, { type: 'triangle', f, f1: f * 0.62, dur: 0.05, gain: 0.3, attack: 0.001 });
      k.tone(out, t, { type: 'square', f: f * 2.4, dur: 0.025, gain: 0.07, attack: 0.001 });
    },
  },

  // Specials
  charge: {
    make(k, out, t, o) {
      if (o.who === 'robot') {
        // Servo whine winding up over the rocket's 14-tick startup.
        k.synth(out, t, {
          oscs: [{ type: 'sawtooth', f: 170, f1: 760 }, { type: 'square', f: 342, f1: 1530, gain: 0.3 }],
          filter: { type: 'bandpass', f: 500, f1: 2200, q: 2 },
          dur: 0.24, gain: 0.34, attack: 0.2,
        });
        k.noise(out, t, { filter: 'highpass', f: 5000, dur: 0.24, gain: 0.05, attack: 0.2 });
      } else if (o.who === 'hana') {
        // Three taps on the tablet, climbing, over the heart's 12-tick startup.
        [784, 988, 1175].forEach((f, i) => {
          k.tone(out, t + i * 0.055, { type: 'square', f, dur: 0.05, gain: 0.09, attack: 0.002 });
          k.tone(out, t + i * 0.055, { type: 'triangle', f: f * 2, dur: 0.04, gain: 0.05, attack: 0.002 });
        });
      } else {
        // Static building over the dash's 7-tick startup.
        k.crackle(out, t, { dur: 0.13, gain: 0.4, rise: true });
        k.tone(out, t, { type: 'sawtooth', f: 260, f1: 1150, dur: 0.13, gain: 0.07, attack: 0.1 });
      }
    },
  },
  dash: {
    make(k, out, t) {
      const f = k.vary(1700, 0.06);
      k.synth(out, t, {
        oscs: [{ type: 'sawtooth', f, f1: 210 }, { type: 'square', f: f * 1.06, f1: 250, gain: 0.5 }],
        filter: { type: 'bandpass', f: 2400, f1: 700, q: 1.2 },
        dur: 0.2, gain: 0.34, attack: 0.004,
      });
      k.noise(out, t, { f: 1100, f1: 4200, q: 1, dur: 0.22, gain: 0.24, attack: 0.03 });
      k.crackle(out, t, { dur: 0.2, gain: 0.26 });
    },
  },
  dashHit: {
    make(k, out, t) {
      k.tone(out, t, { f: 170, f1: 48, dur: 0.2, gain: 0.5, attack: 0.001 });
      k.tone(out, t, { type: 'sawtooth', f: k.vary(2300), f1: 280, dur: 0.14, gain: 0.14, attack: 0.001 });
      k.crackle(out, t, { dur: 0.3, gain: 0.5, f: 3600 });
      k.tone(out, t, { type: 'square', f: 112, dur: 0.16, gain: 0.1, attack: 0.002 });
    },
  },
  rocket: {
    make(k, out, t) {
      k.tone(out, t, { f: 120, f1: 36, dur: 0.26, gain: 0.55, attack: 0.002 });
      k.noise(out, t, { filter: 'lowpass', f: 3600, f1: 420, dur: 0.4, gain: 0.4, attack: 0.004 });
      k.noise(out, t, { filter: 'highpass', f: 4200, dur: 0.16, gain: 0.14, attack: 0.002 });
    },
  },
  explosion: {
    make(k, out, t) {
      k.tone(out, t, { f: 96, f1: 30, dur: 0.55, gain: 0.5, attack: 0.002 });
      k.noise(out, t, { filter: 'lowpass', f: 2800, f1: 180, dur: 0.6, gain: 0.42, attack: 0.003 });
      k.noise(out, t, { filter: 'highpass', f: 2400, dur: 0.05, gain: 0.3, attack: 0.001 });
      clank(k, out, t, 430, 0.08, 0.3);
    },
  },
  fizzle: {
    low: true,
    make(k, out, t, o) {
      if (o.kind === 'heart') {
        // A heart that reached nobody: two notes falling away.
        k.tone(out, t, { type: 'square', f: 880, f1: 660, dur: 0.07, gain: 0.07, attack: 0.002 });
        k.tone(out, t + 0.06, { type: 'square', f: 587, f1: 392, dur: 0.1, gain: 0.06, attack: 0.002 });
        return;
      }
      k.noise(out, t, { f: 1300, f1: 300, q: 0.8, dur: 0.22, gain: 0.2, attack: 0.01 });
      k.tone(out, t, { f: 320, f1: 110, dur: 0.14, gain: 0.07 });
    },
  },
  // Hana's pixel heart leaving her finger: an old arcade "pew", rising.
  heart: {
    make(k, out, t) {
      const f = k.vary(660, 0.04);
      k.tone(out, t, { type: 'square', f, f1: f * 2, glide: 0.09, dur: 0.16, gain: 0.16, attack: 0.002 });
      k.tone(out, t, { type: 'triangle', f: f * 2, f1: f * 3, glide: 0.09, dur: 0.14, gain: 0.1, attack: 0.002 });
      k.noise(out, t, { filter: 'highpass', f: 6000, dur: 0.04, gain: 0.06, attack: 0.001 });
    },
  },
  // ...and landing: a bright pop, a chime, a small thump for the body it hit.
  heartHit: {
    make(k, out, t) {
      k.tone(out, t, { type: 'square', f: k.vary(1320, 0.03), f1: 440, dur: 0.11, gain: 0.2, attack: 0.001 });
      k.bell(out, t + 0.02, { f: 1760, dur: 0.3, gain: 0.1 });
      k.noise(out, t, { f: 2600, q: 0.9, dur: 0.05, gain: 0.24, attack: 0.001 });
      k.tone(out, t, { f: 180, f1: 70, dur: 0.12, gain: 0.3, attack: 0.001 });
    },
  },

  // The finishing blow, the biggest sound in the game. It rings on through
  // the half second of slow motion.
  ko: {
    duck: 1.3,
    make(k, out, t) {
      k.tone(out, t, { f: 74, f1: 27, glide: 0.7, dur: 1.2, gain: 0.62, attack: 0.002 });
      k.tone(out, t, { f: 210, f1: 50, dur: 0.2, gain: 0.4, attack: 0.001 });
      k.noise(out, t, { f: 1300, q: 0.7, dur: 0.1, gain: 0.36, attack: 0.001 });
      k.noise(out, t, { filter: 'lowpass', f: 4200, f1: 140, dur: 1, gain: 0.4, attack: 0.003 });
      k.synth(out, t, {
        oscs: [{ type: 'sawtooth', f: 440, f1: 110 }, { type: 'sawtooth', f: 446, f1: 112 }],
        filter: { type: 'lowpass', f: 1800, f1: 400 },
        dur: 0.9, gain: 0.1, attack: 0.005,
      });
      // The blow, heard again off the rooftops.
      for (const [delay, level] of [[0.16, 0.16], [0.33, 0.08]]) {
        k.noise(out, t + delay, { filter: 'lowpass', f: 1200, f1: 300, dur: 0.22, gain: level, attack: 0.004 });
      }
    },
  },
  koLand: {
    make(k, out, t, o) {
      k.tone(out, t, { f: 104, f1: 40, dur: 0.28, gain: 0.5, attack: 0.002 });
      k.noise(out, t, { filter: 'lowpass', f: 900, f1: 180, dur: 0.2, gain: 0.36, attack: 0.002 });
      if (o.who === 'robot') {
        // Loose parts settling.
        clank(k, out, t, 610, 0.1, 0.2);
        clank(k, out, t + 0.07, 910, 0.06, 0.15);
        clank(k, out, t + 0.15, 760, 0.035, 0.12);
      }
    },
  },

  // Round and match
  round: {
    make(k, out, t) {
      DRUMS.taiko(k, out, t, 0.5);
      DRUMS.taiko(k, out, t + 0.2, 0.62);
      phrase(k, out, t, 'koto', 0.2, [[0.4, 69, 0.12], [0.52, 74, 0.12], [0.64, 76, 0.5]]);
    },
  },
  // FIGHT!: a gong.
  fight: {
    make(k, out, t) {
      const f = 147;
      k.bell(out, t, { f, dur: 1.7, gain: 0.3, ratios: [1, 1.48, 2.02, 2.74, 3.76, 5.1] });
      k.tone(out, t, { f: f / 2, dur: 0.9, gain: 0.26, attack: 0.004 });
      k.noise(out, t, { filter: 'lowpass', f: 3000, f1: 500, dur: 0.12, gain: 0.26, attack: 0.001 });
    },
  },
  timeUp: {
    duck: 1.2,
    make(k, out, t) {
      k.bell(out, t, { f: 880, dur: 0.5, gain: 0.2 });
      k.bell(out, t + 0.24, { f: 659, dur: 0.5, gain: 0.2 });
      k.bell(out, t + 0.48, { f: 440, dur: 0.9, gain: 0.24 });
    },
  },
  tick: {
    low: true,
    make(k, out, t) {
      k.tone(out, t, { f: 1150, f1: 940, dur: 0.04, gain: 0.1, attack: 0.001 });
      k.tone(out, t, { type: 'triangle', f: 575, dur: 0.025, gain: 0.05, attack: 0.001 });
    },
  },
  win: {
    duck: 1.8,
    make(k, out, t) {
      DRUMS.taiko(k, out, t, 0.45);
      phrase(k, out, t, 'lead', 0.17, [[0, 76, 0.11], [0.12, 80, 0.11], [0.24, 83, 0.11], [0.36, 88, 0.85]]);
      phrase(k, out, t, 'pad', 0.07, [[0.36, 64, 0.5], [0.36, 68, 0.5], [0.36, 71, 0.5]]);
      DRUMS.taiko(k, out, t + 0.36, 0.55);
      DRUMS.crash(k, out, t + 0.36, 0.5);
    },
  },
  lose: {
    duck: 1.9,
    make(k, out, t) {
      phrase(k, out, t, 'koto', 0.24, [[0, 76, 0.2], [0.22, 74, 0.2], [0.44, 71, 0.2], [0.66, 67, 0.2], [0.9, 52, 0.4]]);
      phrase(k, out, t, 'sub', 0.3, [[0.9, 40, 0.9]]);
      DRUMS.taiko(k, out, t + 0.9, 0.45);
    },
  },
  draw: {
    duck: 1.3,
    make(k, out, t) {
      phrase(k, out, t, 'koto', 0.22, [[0, 69, 0.14], [0.16, 69, 0.14], [0.34, 62, 0.4], [0.34, 69, 0.4], [0.34, 76, 0.4]]);
    },
  },

  // Menus (their own bus: still heard while the game is paused)
  uiMove: {
    bus: 'ui', gap: 0.03,
    make(k, out, t) {
      k.tone(out, t, { type: 'triangle', f: 700, dur: 0.05, gain: 0.22, attack: 0.002 });
    },
  },
  uiSelect: {
    bus: 'ui',
    make(k, out, t) {
      k.tone(out, t, { type: 'triangle', f: 660, dur: 0.07, gain: 0.24, attack: 0.002 });
      k.tone(out, t + 0.06, { type: 'triangle', f: 990, dur: 0.14, gain: 0.26, attack: 0.002 });
      k.tone(out, t + 0.06, { f: 1980, dur: 0.1, gain: 0.06, attack: 0.002 });
    },
  },
  pause: {
    bus: 'ui',
    make(k, out, t) {
      k.tone(out, t, { type: 'triangle', f: 880, dur: 0.08, gain: 0.22, attack: 0.002 });
      k.tone(out, t + 0.08, { type: 'triangle', f: 587, dur: 0.14, gain: 0.22, attack: 0.002 });
    },
  },
  resume: {
    bus: 'ui',
    make(k, out, t) {
      k.tone(out, t, { type: 'triangle', f: 587, dur: 0.08, gain: 0.22, attack: 0.002 });
      k.tone(out, t + 0.08, { type: 'triangle', f: 880, dur: 0.14, gain: 0.22, attack: 0.002 });
    },
  },
};

// Sustained sounds. Each returns { setPan(pan), stop() }.
const LOOPS = {
  // The rocket fist in flight: a wobbling roar over a low hum.
  rocket(k, dest, opts = {}, t = k.ctx.currentTime) {
    const { ctx } = k;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(1, t + 0.04);
    const panner = k.panner(opts.pan ?? 0.001); // a panner even when centered: the fist moves
    const last = panner || out;
    if (panner) out.connect(panner);
    last.connect(dest);

    const roar = ctx.createBufferSource();
    roar.buffer = k.noiseBuffer;
    roar.loop = true;
    const level = ctx.createGain();
    level.gain.value = 0.42;
    level.connect(out);
    const band = k.filter({ type: 'bandpass', f: 950, q: 0.8 }, t, 0, level);
    roar.connect(band);
    const wobble = ctx.createOscillator();
    wobble.frequency.value = 21;
    const depth = ctx.createGain();
    depth.gain.value = 380;
    wobble.connect(depth);
    depth.connect(band.frequency);
    const hum = ctx.createOscillator();
    hum.type = 'sawtooth';
    hum.frequency.value = 84;
    const humLevel = ctx.createGain();
    humLevel.gain.value = 0.07;
    hum.connect(k.filter({ type: 'lowpass', f: 420 }, t, 0, humLevel));
    humLevel.connect(out);

    const sources = [roar, wobble, hum];
    sources.forEach((src, i) => k.run(src, t, undefined, i === 0 ? last : null));
    return {
      setPan(pan) {
        if (panner && pan !== undefined) panner.pan.setTargetAtTime(clamp(pan, -1, 1) * 0.6, ctx.currentTime, 0.03);
      },
      stop() {
        const now = ctx.currentTime;
        out.gain.cancelScheduledValues(now);
        out.gain.setTargetAtTime(0, now, 0.02);
        for (const src of sources) src.stop(now + 0.15);
      },
    };
  },
};

// --- Music ---------------------------------------------------------------------
// Both pieces are written as bars of sixteen steps (sixteenth notes).
// Notes: a name ("e5", "f#4") starts a note, "-" holds it, "." is silence.
// Drums: "x" a hit, "X" an accented one, "o" a soft one, "." nothing.

const SEMITONE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

function midiOf(name) {
  const m = /^([a-g])(#?)(\d)$/.exec(name);
  if (!m) throw new Error(`audio.js: bad note "${name}"`);
  return 12 * (Number(m[3]) + 1) + SEMITONE[m[1]] + (m[2] ? 1 : 0);
}

// "e5 - . g5 …" → [{ step, midi, len }]
function notesOf(bar) {
  const tokens = bar.trim().split(/\s+/);
  if (tokens.length !== 16) throw new Error(`audio.js: a bar needs 16 steps, got ${tokens.length}: "${bar}"`);
  const notes = [];
  tokens.forEach((token, step) => {
    if (token === '-') {
      if (notes.length) notes[notes.length - 1].len++;
    } else if (token !== '.') {
      notes.push({ step, midi: midiOf(token), len: 1 });
    }
  });
  return notes;
}

function hitsOf(bar) {
  if (bar.length !== 16) throw new Error(`audio.js: a drum bar needs 16 steps: "${bar}"`);
  const level = { x: 1, X: 1.35, o: 0.5 };
  return [...bar].flatMap((c, step) => (level[c] ? [{ step, level: level[c] }] : []));
}

// The fight theme: E minor, 16 bars. Bars 1–8 are the riff, 9–16 climb higher
// over a busier beat. The chords, one per bar:
//   Em Em C D | Em Em C B | G D Em Em | C D Em B
const FIGHT_ROOTS = [40, 40, 36, 38, 40, 40, 36, 35, 43, 38, 40, 40, 36, 38, 40, 35];
const CHORDS = {
  35: [59, 63, 66, 71], 36: [60, 64, 67, 72], 38: [62, 66, 69, 74], 40: [64, 67, 71, 76], 43: [55, 59, 62, 67],
};
const FIGHT_LEAD = [
  'e5 . . e5 . . g5 . a5 . g5 . e5 . d5 .',
  'e5 - - - . . b4 . d5 . e5 . . . . .',
  'g5 . . g5 . . a5 . b5 . a5 . g5 . e5 .',
  'f#5 - - - . . d5 . f#5 . a5 . - - . .',
  'e5 . . e5 . . g5 . a5 . g5 . e5 . d5 .',
  'e5 - - - . . b4 . d5 . e5 . g5 . a5 .',
  'b5 - - a5 - - g5 - e5 - - g5 - - e5 .',
  'd#5 - - - f#5 - - - b5 - - - - - . .',
  'b5 - - - - - d6 - - - b5 - g5 - - -',
  'a5 - - - - - f#5 - - - d5 - f#5 - a5 -',
  'g5 - - e5 - - b4 - e5 - - g5 - - b5 -',
  'e6 - - - - - - - . . b5 . d6 . e6 .',
  'g6 - - e6 - - c6 - g5 - - c6 - - e6 -',
  'f#6 - - d6 - - a5 - f#5 - - a5 - - d6 -',
  'e6 - b5 - g5 - e5 - g5 - b5 - e6 - g6 -',
  'f#6 - - - d#6 - - - b5 - - - . . . .',
];
// Bass: semitones above the bar's root on each step.
const BASS_RIFF = '0 . 0 . 12 . 0 . 0 . 0 . 12 . 7 .';
const BASS_GALLOP = '0 . 0 0 12 . 0 0 0 . 0 0 12 . 7 .';

function fightTheme(final) {
  const second = (bar) => bar >= 8;
  const bass = FIGHT_ROOTS.map((root, bar) => (second(bar) ? BASS_GALLOP : BASS_RIFF).split(' ')
    .flatMap((offset, step) => (offset === '.' ? [] : [{ step, midi: root + Number(offset), len: 1.7 }])));
  // Broken chords, six notes long against the four-beat bar so the accents keep moving.
  const arp = FIGHT_ROOTS.map((root) => Array.from({ length: 16 }, (_, step) => (
    { step, midi: CHORDS[root][[0, 1, 2, 3, 2, 1][step % 6]], len: 1 })));
  const lead = FIGHT_LEAD.map(notesOf);
  const fill = (bar) => bar % 8 === 7;
  return {
    piece: 'fight',
    bpm: final ? 160 : 148,
    bars: 16,
    parts: [
      { inst: 'lead', gain: 0.16, bars: lead },
      // The deciding round doubles the lead an octave down and keeps the
      // broken chords going from the first bar.
      { inst: 'arp', gain: 0.1, bars: lead.map((bar) => (final ? bar.map((n) => ({ ...n, midi: n.midi - 12 })) : [])) },
      { inst: 'arp', gain: 0.09, bars: arp.map((bar, i) => (final || second(i) ? bar : [])) },
      { inst: 'bass', gain: 0.3, bars: bass },
    ],
    drums: [
      { drum: 'kick', gain: 0.5, bars: FIGHT_ROOTS.map((_, bar) => hitsOf(second(bar) ? 'x..x..x.x..x..x.' : 'x.....x.x.....x.')) },
      { drum: 'snare', gain: 0.42, bars: FIGHT_ROOTS.map((_, bar) => hitsOf(fill(bar) ? '....x.....x.xxXX' : '....X.......X...')) },
      { drum: 'hat', gain: 0.6, bars: FIGHT_ROOTS.map((_, bar) => hitsOf(final || second(bar) ? 'xoxoxoxoxoxoxoxo' : 'x.x.x.x.x.x.x.x.')) },
      { drum: 'crash', gain: 0.45, bars: FIGHT_ROOTS.map((_, bar) => hitsOf(bar % 8 === 0 ? 'x...............' : '................')) },
    ],
  };
}

// The title theme: A minor pentatonic, slow, 16 bars. A plucked melody over a
// drone and a big drum; the second time round a flute answers it and the
// percussion fills in, ending on a drum roll back to the top.
//   Am Am F G | Am Am D E, twice
const TITLE_KOTO = [
  'a4 . . . e5 . . . d5 . c5 . a4 . . .',
  '. . . . g4 . a4 . c5 - - - . . . .',
  'a4 . . . c5 . . . e5 . d5 . c5 . . .',
  'd5 . . . g4 . . . d5 . e5 . g5 - - -',
  'a5 . . . e5 . . . d5 . c5 . a4 . . .',
  '. . . . c5 . d5 . e5 - - - . . g5 .',
  'a5 . g5 . e5 . d5 . . . a4 . d5 - - -',
  'e5 . . . b4 . . . e5 . . . b5 - - -',
];
const TITLE_FLUTE = [
  'e5 - - - - - - - - - - - d5 - - -',
  'c5 - - - - - - - a4 - - - - - - -',
  'c5 - - - - - - - e5 - - - - - - -',
  'd5 - - - - - - - - - - - b4 - - -',
  'e5 - - - - - - - g5 - - - - - - -',
  'a5 - - - - - - - - - - - g5 - e5 -',
  'd5 - - - - - - - a5 - - - - - - -',
  'b5 - - - - - - - - - - - . . . .',
];
const TITLE_ROOTS = [45, 45, 41, 43, 45, 45, 38, 40];

function titleTheme() {
  const twice = (bars) => [...bars, ...bars];
  const none = Array.from({ length: 8 }, () => []);
  const secondTime = (pattern) => [...none, ...Array.from({ length: 8 }, () => hitsOf(pattern))];
  const taiko = Array.from({ length: 16 }, (_, bar) => hitsOf(
    bar === 15 ? 'X.......o.o.oxxX' : bar % 8 === 7 ? 'X.....o...o.o.x.' : bar % 8 >= 4 ? 'X.....o...o.....' : 'X.........o.....'));
  return {
    piece: 'title',
    bpm: 92,
    bars: 16,
    parts: [
      { inst: 'koto', gain: 0.3, bars: twice(TITLE_KOTO.map(notesOf)) },
      { inst: 'flute', gain: 0.075, bars: [...none, ...TITLE_FLUTE.map(notesOf)] },
      // Root, fifth and octave, held for the bar.
      { inst: 'pad', gain: 0.05, bars: twice(TITLE_ROOTS.map((root) => [0, 7, 12].map((up) => ({ step: 0, midi: root + up, len: 16 })))) },
      { inst: 'sub', gain: 0.2, bars: twice(TITLE_ROOTS.map((root) => [{ step: 0, midi: root, len: 6 }, { step: 8, midi: root, len: 6 }])) },
    ],
    drums: [
      { drum: 'taiko', gain: 0.3, bars: taiko },
      { drum: 'click', gain: 0.3, bars: secondTime('....x.......x...') },
      { drum: 'shaker', gain: 0.6, bars: secondTime('o.o.x.o.o.o.x.o.') },
    ],
  };
}

const TRACKS = { title: titleTheme(), fight: fightTheme(false), final: fightTheme(true) };

function stepSeconds(track) {
  return 60 / track.bpm / 4;
}

// Everything `track` plays on one step, at time t. Steps count up forever and
// wrap around the piece. `solo` (QA only) keeps one instrument or drum.
function scheduleStep(k, out, track, step, t, solo) {
  const at = ((step % (track.bars * 16)) + track.bars * 16) % (track.bars * 16);
  const bar = Math.floor(at / 16);
  const inBar = at % 16;
  const stepDur = stepSeconds(track);
  for (const part of track.parts) {
    if (solo && part.inst !== solo) continue;
    for (const note of part.bars[bar]) {
      if (note.step === inBar) INSTRUMENTS[part.inst](k, out, t, note.midi, note.len * stepDur, part.gain);
    }
  }
  for (const part of track.drums) {
    if (solo && part.drum !== solo) continue;
    for (const hit of part.bars[bar]) {
      if (hit.step === inBar) DRUMS[part.drum](k, out, t, part.gain * hit.level);
    }
  }
}

// --- Mixer -----------------------------------------------------------------------

// music → duck → muffle ┐
// sfx ──────────────────┼→ master → limiter → speakers
// ui ───────────────────┘
// `raw` leaves the limiter out (for measuring levels in KF.Audio.render).
function buildGraph(ctx, raw = false) {
  const gain = (value, to) => {
    const node = ctx.createGain();
    node.gain.value = value;
    node.connect(to);
    return node;
  };
  let end = ctx.destination;
  if (!raw) {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 6;
    limiter.ratio.value = 14;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.12;
    limiter.connect(end);
    end = limiter;
  }
  const master = gain(MIX.master, end);
  const muffle = ctx.createBiquadFilter();
  muffle.type = 'lowpass';
  muffle.frequency.value = OPEN;
  muffle.connect(master);
  const duck = gain(1, muffle);
  return { master, muffle, duck, music: gain(MIX.music, duck), sfx: gain(MIX.sfx, master), ui: gain(MIX.ui, master) };
}

function defaultStorage() {
  try {
    return window.localStorage || null; // reading it can throw (blocked cookies, some file:// setups)
  } catch {
    return null;
  }
}

KF.Audio = class Audio {
  constructor({ storage } = {}) {
    this.Context = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
    this.available = !!this.Context;
    this.storage = storage === undefined ? defaultStorage() : storage;
    this.ctx = null;           // created by the first unlock()
    this.kit = null;
    this.graph = null;
    this.paused = false;
    this.muted_ = this.readMuted();
    this.wanted = null;        // the track asked for, playing or not
    this.seq = null;           // the track playing: { name, track, step, time, out }
    this.fading = [];          // tracks fading out: { out, until }
    this.timer = null;
    this.loops = new Map();
    this.last = {};            // when each sound last played (see `gap`)
    this.first = null;         // a sound asked for while the context was still starting
  }

  // True once sound can actually be heard.
  get running() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  // Live sources right now (music notes included); handy for spotting leaks.
  get activeSources() {
    return this.kit ? this.kit.live : 0;
  }

  // Call from a click, tap or key press. Creates the context the first time,
  // and wakes it if the browser suspended it (as phones do in the background).
  unlock() {
    if (!this.available) return;
    try {
      if (!this.ctx) this.init();
      if (this.ctx.state !== 'running') {
        const resumed = this.ctx.resume();
        if (resumed && resumed.then) resumed.then(() => this.onRunning(), () => {});
      }
    } catch (error) {
      console.warn('Sound is off: could not start audio.', error);
      this.available = false;
      this.ctx = null;
    }
  }

  init() {
    this.ctx = new this.Context();
    this.kit = new Kit(this.ctx);
    this.graph = buildGraph(this.ctx);
    this.graph.master.gain.value = this.muted_ ? 0 : MIX.master;
    this.applyPaused(0);
    this.applyMusic();
  }

  // The context takes a moment to start after the first gesture. The sound
  // that gesture asked for (a menu click, usually) plays once it has, if that
  // was quick; nothing older is ever replayed.
  onRunning() {
    const first = this.first;
    this.first = null;
    if (first && Date.now() - first.at < 300) this.play(first.name, first.opts);
    this.pump();
  }

  play(name, opts = {}) {
    const sound = SOUNDS[name];
    if (!sound || !this.ctx) return;
    if (!this.running) {
      this.first = { name, opts, at: Date.now() };
      return;
    }
    if (this.paused && sound.bus !== 'ui') return;
    try {
      const t = this.ctx.currentTime;
      const key = name + (opts.who || '');
      if (t - (this.last[key] ?? -1) < (sound.gap ?? 0.04)) return;
      if (sound.low && this.kit.live > MAX_SOURCES) return;
      this.last[key] = t;
      this.kit.oneShot(this.graph[sound.bus || 'sfx'], opts, (out) => sound.make(this.kit, out, t, opts));
      if (sound.duck) this.duck(sound.duck);
    } catch (error) {
      console.warn(`Sound "${name}" failed.`, error);
    }
  }

  setLoop(name, on, opts = {}) {
    if (!LOOPS[name]) return;
    const loop = this.loops.get(name);
    try {
      if (!on) {
        if (loop) loop.stop();
        this.loops.delete(name);
      } else if (loop) {
        loop.setPan(opts.pan);
      } else if (this.running) {
        this.loops.set(name, LOOPS[name](this.kit, this.graph.sfx, opts));
      }
    } catch (error) {
      console.warn(`Sound "${name}" failed.`, error);
      this.loops.delete(name);
    }
  }

  music(track) {
    if (track && !TRACKS[track]) return;
    this.wanted = track || null;
    if (this.ctx) this.applyMusic();
  }

  applyMusic() {
    const { ctx, seq, wanted } = this;
    if ((seq ? seq.name : null) === wanted) return;
    const next = wanted ? TRACKS[wanted] : null;
    // fight ↔ final are one piece: carry on from the same step, just harder.
    if (seq && next && seq.track.piece === next.piece) {
      seq.name = wanted;
      seq.track = next;
      return;
    }
    const now = ctx.currentTime;
    if (seq) {
      seq.out.gain.cancelScheduledValues(now);
      seq.out.gain.setTargetAtTime(0, now, FADE / 4);
      this.fading.push({ out: seq.out, until: now + FADE * 2 });
      this.seq = null;
    }
    if (next) {
      const out = ctx.createGain();
      out.gain.setValueAtTime(0, now);
      out.gain.linearRampToValueAtTime(1, now + (seq ? FADE : 0.05));
      out.connect(this.graph.music);
      this.seq = { name: wanted, track: next, step: 0, time: now + 0.06, out };
    }
    if (this.timer === null && typeof setInterval === 'function') {
      this.timer = setInterval(() => this.pump(), PUMP_MS);
    }
    this.pump();
  }

  // Keep the next LOOKAHEAD seconds of music scheduled.
  pump() {
    const { ctx, seq } = this;
    if (!ctx) return;
    const now = ctx.currentTime;
    this.fading = this.fading.filter((f) => now < f.until || (f.out.disconnect(), false));
    if (!seq) {
      if (!this.fading.length && this.timer !== null) {
        clearInterval(this.timer);
        this.timer = null;
      }
      return;
    }
    const stepDur = stepSeconds(seq.track);
    if (seq.time < now) {
      // The timer was held up (a hidden tab, a long frame). Skip what was
      // missed rather than playing it all at once, and stay on the beat.
      const missed = Math.ceil((now - seq.time) / stepDur);
      seq.step += missed;
      seq.time += missed * stepDur;
    }
    try {
      while (seq.time < now + LOOKAHEAD) {
        scheduleStep(this.kit, seq.out, seq.track, seq.step, seq.time);
        seq.step++;
        seq.time += stepSeconds(seq.track);
      }
    } catch (error) {
      console.warn('Music stopped.', error);
      this.seq = null;
      this.wanted = null;
    }
  }

  // Dip the music under a big sound, then let it back up.
  duck(seconds) {
    const gain = this.graph.duck.gain;
    const now = this.ctx.currentTime;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(0.3, now, 0.03);
    gain.setTargetAtTime(1, now + seconds, 0.3);
  }

  setPaused(paused) {
    this.paused = !!paused;
    if (this.ctx) this.applyPaused(0.05);
  }

  applyPaused(ease) {
    const { music, muffle, sfx } = this.graph;
    const now = this.ctx.currentTime;
    const set = (param, value) => {
      if (ease) param.setTargetAtTime(value, now, ease);
      else param.value = value;
    };
    set(music.gain, MIX.music * (this.paused ? PAUSED_MUSIC : 1));
    set(muffle.frequency, this.paused ? MUFFLED : OPEN);
    set(sfx.gain, this.paused ? 0 : MIX.sfx);
  }

  get muted() {
    return this.muted_;
  }

  setMuted(muted) {
    this.muted_ = !!muted;
    try {
      if (this.storage) this.storage.setItem(STORAGE_KEY, this.muted_ ? '1' : '0');
    } catch {
      // Not remembered this time; the mute itself still works.
    }
    if (this.ctx) this.graph.master.gain.setTargetAtTime(this.muted_ ? 0 : MIX.master, this.ctx.currentTime, 0.02);
  }

  toggleMute() {
    this.setMuted(!this.muted_);
    return this.muted_;
  }

  readMuted() {
    try {
      return !!this.storage && this.storage.getItem(STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  // --- For QA: the same graphs, rendered to a buffer instead of the speakers ---

  // A one-shot (or with { loop: true }, a sustained sound) → Promise<AudioBuffer>.
  // opts: the usual play() options, plus { seconds, raw (no limiter) }.
  static render(name, opts = {}) {
    return offline(opts.seconds || 2.5, opts.raw, (kit, graph, t) => {
      if (opts.loop) {
        if (!LOOPS[name]) throw new Error(`No sustained sound called "${name}"`);
        LOOPS[name](kit, graph.sfx, opts, t);
        return;
      }
      const sound = SOUNDS[name];
      if (!sound) throw new Error(`No sound called "${name}"`);
      kit.oneShot(graph[sound.bus || 'sfx'], opts, (out) => sound.make(kit, out, t, opts));
    });
  }

  // `seconds` of a track from `fromStep` → Promise<AudioBuffer>. `solo` names
  // one instrument or drum ('lead', 'kick', …) to hear on its own.
  static renderMusic(name, seconds = 16, { raw = false, fromStep = 0, solo } = {}) {
    return offline(seconds, raw, (kit, graph, t) => {
      const track = TRACKS[name];
      if (!track) throw new Error(`No track called "${name}"`);
      const stepDur = stepSeconds(track);
      for (let i = 0; i * stepDur < seconds; i++) scheduleStep(kit, graph.music, track, fromStep + i, t + i * stepDur, solo);
    });
  }
};

// Chrome's limiter squashes whatever plays in its first instant, which never
// happens live (the context has long been running). So the sound starts a
// little way in, and that lead-in is cut off the result.
const RENDER_LEAD = 0.25;

function offline(seconds, raw, build) {
  const Offline = typeof window !== 'undefined' ? window.OfflineAudioContext || window.webkitOfflineAudioContext : null;
  if (!Offline) return Promise.reject(new Error('This browser cannot render audio offline.'));
  try {
    const lead = Math.round(RENDER_LEAD * RENDER_RATE);
    const length = Math.ceil(seconds * RENDER_RATE);
    const ctx = new Offline(2, lead + length, RENDER_RATE);
    build(new Kit(ctx), buildGraph(ctx, raw), RENDER_LEAD);
    return ctx.startRendering().then((rendered) => {
      const buffer = ctx.createBuffer(2, length, RENDER_RATE);
      for (const channel of [0, 1]) buffer.getChannelData(channel).set(rendered.getChannelData(channel).subarray(lead));
      return buffer;
    });
  } catch (error) {
    return Promise.reject(error);
  }
}

KF.Audio.SOUNDS = Object.keys(SOUNDS);
KF.Audio.LOOPS = Object.keys(LOOPS);
// name → { bpm, bars, seconds } (one time through)
KF.Audio.TRACKS = Object.fromEntries(Object.entries(TRACKS).map(([name, t]) => (
  [name, { bpm: t.bpm, bars: t.bars, seconds: t.bars * 16 * stepSeconds(t) }])));
})();
