// On-screen buttons for phones, played with two thumbs: the left one slides
// between ◀ and ▶, the right one taps Punch, Kick, Jump and the special.
// read() returns the same input object as KF.Keyboard.read(), and the game
// merges the two, so the fighter can't tell a thumb from a key.
//
// Each pad follows the fingers on it by pointer id. A thumb can slide from
// one button to the next without lifting (◀ to ▶, or Punch to Kick), and a
// thumb that drifts off the pad keeps its last button until it lifts.
KF.TouchPad = class TouchPad {
  constructor(root) {
    this.root = root;
    this.fingers = new Map();      // pointer id → the button element under it
    this.pressed = new Set();      // buttons newly pressed since the last tick

    for (const pad of root.querySelectorAll('.pad')) {
      const keys = [...pad.querySelectorAll('[data-key]')];
      pad.addEventListener('pointerdown', (e) => {
        e.preventDefault(); // no text selection, no ghost mouse click
        // Keep getting this finger's moves if it slides off the pad.
        try { pad.setPointerCapture(e.pointerId); } catch { /* the finger is already gone */ }
        this.follow(e, keys, true);
      });
      pad.addEventListener('pointermove', (e) => {
        if (this.fingers.has(e.pointerId)) this.follow(e, keys, false);
      });
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        pad.addEventListener(type, (e) => this.lift(e.pointerId));
      }
      pad.addEventListener('contextmenu', (e) => e.preventDefault()); // long press
    }
    window.addEventListener('blur', () => this.clear());
  }

  // Put this finger on the button it's over. Touching down between buttons
  // takes the nearest one; while sliding, it only changes on reaching another.
  follow(e, keys, down) {
    const inside = (key) => {
      const r = key.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    };
    const gap = (key) => {
      const r = key.getBoundingClientRect();
      return Math.hypot(e.clientX - (r.left + r.right) / 2, e.clientY - (r.top + r.bottom) / 2);
    };
    let key = keys.find(inside);
    if (!key && down) key = keys.reduce((a, b) => (gap(b) < gap(a) ? b : a));
    if (!key || key === this.fingers.get(e.pointerId)) return;
    this.fingers.set(e.pointerId, key);
    this.pressed.add(key.dataset.key);
    this.show();
  }

  lift(id) {
    if (this.fingers.delete(id)) this.show();
  }

  clear() {
    this.fingers.clear();
    this.pressed.clear();
    this.show();
  }

  // Light up the buttons being held.
  show() {
    const held = new Set(this.fingers.values());
    for (const key of this.root.querySelectorAll('[data-key]')) key.classList.toggle('on', held.has(key));
  }

  // The special button is down + punch in one: it presses punch with "down
  // was held", which is what the fighter takes for its special move.
  read() {
    const held = new Set([...this.fingers.values()].map((key) => key.dataset.key));
    const special = this.pressed.has('special');
    return {
      left: held.has('left'),
      right: held.has('right'),
      up: held.has('up'),
      down: held.has('special'),
      punch: held.has('punch') || held.has('special'),
      kick: held.has('kick'),
      pressed: { up: this.pressed.has('up'), punch: this.pressed.has('punch') || special, kick: this.pressed.has('kick') },
      downAtPress: { punch: special },
    };
  }

  endTick() {
    this.pressed.clear();
  }
};
