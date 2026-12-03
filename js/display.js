// Fitting the picture to the screen's real pixels.
//
// A canvas looks soft whenever the browser has to resample it: when its box
// on the page isn't a whole number of screen pixels wide, or doesn't start on
// one, every pixel drawn is smeared across its neighbours on the way to the
// glass. The stylesheet can't promise either (the stage is "as wide as fits",
// centered), so KF.Display takes the size the stylesheet arrives at, rounds
// it down to whole device pixels in exact 16:9, and nudges the stage onto the
// pixel grid. The canvas then gets exactly that many pixels: one drawn per
// one shown, on any pixel ratio.
//
// KF.Governor is what keeps that affordable on a phone. A sharp phone screen
// has several times the pixels of the logical stage. If frames start coming
// late it draws fewer (the canvas is then stretched a little, as it used to
// be), and if drawing fewer doesn't help it puts them back and stops trying:
// the hold-up was something else (a battery saver capping the frame rate, say).
(() => {
const { max, min, floor, round } = Math;

KF.Display = class Display {
  constructor(stage) {
    this.stage = stage;
    this.width = 0;       // the stage on screen, in device pixels
    this.height = 0;
    this.fitted = '';     // what it was last fitted to
    this.checked = 0;     // frames, for the occasional re-check
    this.governor = new KF.Governor();
  }

  // Called every frame; only does anything when the window, the pixel ratio
  // or the page layout has changed. Returns the canvas size to draw at.
  fit() {
    const dpr = window.devicePixelRatio || 1;
    const now = `${window.innerWidth}x${window.innerHeight}@${dpr} ${document.body.classList.contains('touch')}`;
    // Twice a second, check it's still on the pixel grid: a late font or a
    // wrapped line elsewhere on the page can shift it without a resize.
    if (++this.checked % 30 === 0 && now === this.fitted) {
      const { left, top } = this.stage.getBoundingClientRect();
      const off = (v) => Math.abs(v * dpr - round(v * dpr)) > 0.02;
      if (off(left) || off(top)) this.fitted = '';
    }
    if (now !== this.fitted) {
      this.fitted = now;
      const before = this.width;
      this.place(dpr);
      // A different screen to fill: whatever was learned about the old one is void.
      if (this.width !== before) this.governor.reset(max(0.5, min(1, 1 / dpr)));
    }
    const { quality } = this.governor;
    if (quality === 1) return { width: this.width, height: this.height };
    // Fewer pixels, still 16:9.
    const unit = max(1, round((this.width * quality) / 16));
    return { width: unit * 16, height: unit * 9 };
  }

  place(dpr) {
    const { style } = this.stage;
    style.width = style.height = style.transform = '';
    // What the stylesheet makes of it, rounded down to whole pixels, 16:9.
    const natural = this.stage.getBoundingClientRect();
    const unit = max(1, floor((natural.width * dpr + 0.01) / 16));
    this.width = unit * 16;
    this.height = unit * 9;
    style.width = `${this.width / dpr}px`;
    style.height = `${this.height / dpr}px`;
    // Centering can leave it starting part-way through a pixel.
    const placed = this.stage.getBoundingClientRect();
    const nudge = (v) => round(v * dpr) / dpr - v;
    const dx = nudge(placed.left);
    const dy = nudge(placed.top);
    if (dx || dy) style.transform = `translate(${dx}px, ${dy}px)`;
  }

  // Once per animation frame, with its timestamp.
  frame(now) {
    this.governor.frame(now);
  }
};

// Watches how regularly frames arrive and decides what share of the screen's
// pixels to draw (`quality`, 1 = all of them, per axis).
KF.Governor = class Governor {
  constructor(floor = 0.5) {
    this.reset(floor);
  }

  // `floor`: the least it will go to. Display sets it so the picture never
  // drops below one pixel per CSS pixel, the size it would be on a plain screen.
  reset(floor = this.floor) {
    this.floor = floor;
    this.quality = 1;
    this.settled = false;   // true once it has stopped looking for a better setting
    this.trial = null;      // the step down being tried: { from, late }
    this.gaps = [];
    this.last = null;
    this.skip = 0;
  }

  frame(now) {
    const { WINDOW, LATE_MS, LATE_SHARE, STEP, SETTLE_FRAMES, HITCH_MS, HELPED_LATE, HELPED_MEAN } = Governor;
    const gap = this.last === null ? 0 : now - this.last;
    this.last = now;
    // The first frame, or a pause (another tab, a breakpoint): not a measure of drawing.
    if (this.settled || gap <= 0 || gap > HITCH_MS) return;
    if (this.skip > 0) {
      this.skip--; // the frames right after a change pay for the change itself
      return;
    }
    this.gaps.push(gap);
    if (this.gaps.length < WINDOW) return;
    const late = this.gaps.filter((g) => g > LATE_MS).length / WINDOW;
    const mean = this.gaps.reduce((a, b) => a + b) / WINDOW;
    this.gaps.length = 0;

    if (this.trial) {
      const { from, late: lateBefore, mean: meanBefore } = this.trial;
      this.trial = null;
      // Did it help? Fewer frames late, or frames still late but arriving
      // sooner (a phone that went from 20 a second to 30 is on its way).
      const helped = late <= lateBefore * HELPED_LATE || mean <= meanBefore * HELPED_MEAN;
      if (!helped) {
        // Drawing fewer pixels didn't make frames come sooner, so the picture
        // isn't what's slow. Put them back and leave it alone.
        this.quality = from;
        this.settled = true;
        return;
      }
    }
    if (late > LATE_SHARE && this.quality > this.floor) {
      this.trial = { from: this.quality, late, mean };
      this.quality = max(this.floor, this.quality * STEP);
      this.skip = SETTLE_FRAMES;
    }
  }
};

KF.Governor.WINDOW = 90;         // frames it watches before judging
KF.Governor.LATE_MS = 22;        // a frame this long after the last one has missed 60 a second
KF.Governor.LATE_SHARE = 0.2;    // this many late frames in a window is "not smooth"
KF.Governor.STEP = 0.8;          // each step down draws this share of the pixels, per axis
KF.Governor.HELPED_LATE = 0.7;    // a step down "helped" if late frames fell to this share of what they were...
KF.Governor.HELPED_MEAN = 0.9;    // ...or the average time between frames fell to this share
KF.Governor.SETTLE_FRAMES = 20;  // frames ignored after a change
KF.Governor.HITCH_MS = 250;      // longer gaps than this are the tab being away, not slow drawing
})();
