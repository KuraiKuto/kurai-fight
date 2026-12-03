// Keyboard state shared by both players.
// `held` is what's down right now; `pressed` collects new presses until the
// game consumes them with endTick(), so a quick tap between ticks isn't lost.
// Each press remembers which keys were held with it, so a chord (down +
// punch) keeps its meaning even if down is released before the tick, and a
// punch let go before down goes in never becomes one.
KF.Keyboard = class Keyboard {
  constructor() {
    this.held = new Set();
    this.pressed = new Map();      // code → Set of codes held at the moment of the press
    this.gameKeys = new Set(KF.PLAYERS.flatMap((p) => Object.values(p.controls)));

    window.addEventListener('keydown', (e) => this.onKeyDown(e));
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    // Keys released while the window is unfocused never send keyup, and a
    // press queued just before losing focus shouldn't fire afterwards.
    window.addEventListener('blur', () => {
      this.held.clear();
      this.pressed.clear();
    });
  }

  onKeyDown(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return; // leave browser shortcuts alone
    if (!this.gameKeys.has(e.code)) return;
    e.preventDefault(); // stop arrow keys from scrolling the page
    this.held.add(e.code);
    if (e.repeat) return;
    // A chord needn't land in order: this key joins any press still waiting
    // for the tick whose own key is still down. A key already let go takes
    // nothing with it, so punch-then-down in quick succession stays a punch.
    for (const [code, held] of this.pressed) if (this.held.has(code)) held.add(e.code);
    if (!this.pressed.has(e.code)) this.pressed.set(e.code, new Set(this.held));
  }

  // Snapshot of one player's controls:
  // { left, right, ..., pressed: { up, punch, ... }, downAtPress: { punch, ... } }
  // `downKeys`: the keys that count as "down" for a chord. One player using
  // both sets of keys (1 PLAYER) may hold either down key with either punch.
  read(controls, downKeys = [controls.down]) {
    const state = { pressed: {}, downAtPress: {} };
    for (const [action, code] of Object.entries(controls)) {
      const heldAtPress = this.pressed.get(code);
      state[action] = this.held.has(code);
      state.pressed[action] = !!heldAtPress;
      state.downAtPress[action] = !!heldAtPress && downKeys.some((down) => heldAtPress.has(down));
    }
    return state;
  }

  endTick() {
    this.pressed.clear();
  }

  // One input from several (1 PLAYER mode accepts both sets of keys).
  static merge(...inputs) {
    const state = { pressed: {}, downAtPress: {} };
    for (const input of inputs) {
      for (const [key, value] of Object.entries(input)) {
        if (typeof value === 'boolean') state[key] ||= value;
      }
      for (const group of ['pressed', 'downAtPress']) {
        for (const [action, value] of Object.entries(input[group] || {})) state[group][action] ||= value;
      }
    }
    return state;
  }
};

// Input used when players shouldn't have control (intro, K.O.).
KF.Keyboard.IDLE = Object.freeze({ pressed: Object.freeze({}) });
