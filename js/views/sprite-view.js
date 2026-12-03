// Fighter art from hand-drawn PNG frames (format and timing in
// assets/sprites/README.md). Every frame is a 512×512 canvas with the feet at
// (256, 464), and all of a fighter's frames are drawn at the same scale.
//
// The drawings carry the motion: breathing, the four steps of the walk, the
// wind-up, strike and recovery of each attack, the guard, the landing crouch,
// the victory pose. This view only picks the drawing for the tick (poseName)
// and places it, feet on the fighter's feet, with no squash or lean of its
// own. The game adds the rest: facing, travel, shadows, sparks, the hit flash.
//
// A fighter's idle drawing is asked for first, so the title and select
// screens can show it while the rest loads; until a frame has arrived the
// idle one stands in for it. If any frame fails to load, or isn't 512×512,
// the console says why and that fighter is drawn with the placeholder view.
//
// Options:
//   special: 'name'       which timeline in SPECIALS its special move follows
//   frames: [...]         drawings it has beyond the shared set
//   projectile: 'fx/...'  the drawing of its projectile in flight
//   handless: { frame: other }  drawings to use instead while its fist is away
//                         as a projectile (the robot's arm ends in an open socket)
(() => {
// Every fighter has these drawings.
const SHARED = [
  'idle', 'idle-inhale', 'idle-exhale',
  'walk', 'walk-pass', 'walk-opposite', 'walk-pass-opposite',
  'jump', 'jump-fall', 'land', 'block', 'hit', 'ko',
  'punch-start', 'punch', 'punch-recover',
  'kick-start', 'kick', 'kick-recover',
  'special-start', 'special', 'special-recover',
  'win-ready', 'win',
];

// Loops, as [drawing, last tick it's held on]. Ticks start at 1.
const IDLE = [['idle', 18], ['idle-inhale', 42], ['idle', 68], ['idle-exhale', 80]];
const STEP = 8;                    // ticks per drawing of the walk: a foot comes down every 16
const WALK = ['walk', 'walk-pass', 'walk-opposite', 'walk-pass-opposite'];
// Backing away is the same walk run backward, from the same first step.
const WALK_BACK = ['walk', 'walk-pass-opposite', 'walk-opposite', 'walk-pass'];

// Attacks, as [drawing, last tick it's held on]. Ticks are counted from the
// move's own frame data so the drawings follow it if it's retuned: `s` is the
// last tick of startup, `a` the last active tick, `e` the last tick of the
// move. 'settle' is the stance the fighter is returning to: idle on the
// ground, the jump drawing in the air.
const ATTACKS = {
  punch: [['punch-start', 's'], ['punch', 'a'], ['punch-recover', 'e']],
  kick: [['kick-start', 's'], ['kick', 'a'], ['kick-recover', 'e', -5], ['settle', 'e']],
};
const SPECIALS = {
  lightningDash: [['special-start', 's'], ['special', 'a'], ['special-recover', 'e', -5], ['settle', 'e']],
  // The loaded gauntlet locks on target, fires on the one active tick, then
  // the arm rocks back with its barrel high before it comes down.
  rocketFist: [['special-start', 's', -4], ['punch', 's'], ['special', 'a'], ['special-recoil', 'a', 10], ['special-recover', 'e']],
  // The point is held a moment after the heart has left her finger.
  pixelHeart: [['special-start', 's'], ['special', 'a', 5], ['special-recover', 'e']],
};

KF.SpriteView = class SpriteView {
  constructor(dir, options = {}) {
    this.dir = dir;
    this.timeline = SPECIALS[options.special] || SPECIALS.lightningDash;
    this.handless = options.handless || null;
    this.projectile = options.projectile || null;
    this.images = {};     // frame name → image, once it has loaded
    this.tints = {};      // "frame color" → the frame as a flat shape of that color
    this.loaded = false;  // every frame is in
    this.failed = false;
    const names = [...SHARED, ...(options.frames || []), ...(this.projectile ? [this.projectile] : [])];
    const fail = (err) => {
      if (!this.failed) console.warn(`${err.message}; drawing this fighter with the placeholder view.`);
      this.failed = true;
    };
    // `essential` settles once the idle drawing is in (or has failed), `ready`
    // once every frame is. Neither rejects; main.js waits on them.
    this.essential = this.load('idle').catch(fail);
    this.ready = Promise.all(names.map((name) => (name === 'idle' ? this.essential : this.load(name).catch(fail))))
      .then(() => { this.loaded = !this.failed; });
  }

  load(name) {
    const { SIZE } = KF.SpriteView;
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        if (image.naturalWidth !== SIZE || image.naturalHeight !== SIZE) {
          reject(new Error(`${image.src} is ${image.naturalWidth}×${image.naturalHeight}, expected ${SIZE}×${SIZE}`));
          return;
        }
        // Unpack the PNG now, off the main thread where the browser can, so
        // the first time a drawing is shown doesn't cost a frame mid-fight.
        const keep = () => {
          this.images[name] = image;
          resolve();
        };
        if (image.decode) image.decode().then(keep, keep);
        else keep();
      };
      image.onerror = () => reject(new Error(`Could not load ${image.src}`));
      image.src = `${this.dir}/${name}.png`;
    });
  }

  // `tint` (optional): draw the pose as a flat silhouette of that color (afterimages).
  draw(ctx, f, tint) {
    const name = this.poseName(f);
    const image = !this.failed && (this.images[name] || this.images.idle);
    if (!image) {
      KF.views.placeholder.draw(ctx, f, tint);
      return;
    }
    const frame = this.images[name] ? name : 'idle';
    const { SIZE, FOOT_X, FOOT_Y, SCALE: s } = KF.SpriteView;
    const x = -FOOT_X * s;
    const y = -FOOT_Y * s;
    const size = SIZE * s;

    ctx.save();
    // Local space: origin at the feet, +x is "forward", up is -y.
    ctx.translate(f.x, f.y);
    ctx.scale(f.facing, 1);
    // Thrown back by the knockout, until ko.png takes over on the floor.
    if (f.state === 'ko' && !f.grounded) ctx.rotate(-Math.min(1, f.stateFrame / 12) * 0.45);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // An outline around the normal art: white for the flash of a hit taken,
    // blue for as long as a guard holds, so the two read apart at a glance
    // from the far side of the stage. The silhouette is stamped around the
    // pose at a few px, then the pose goes on top.
    const rim = tint ? null : KF.isFlashing(f) ? '#fff' : f.state === 'block' ? KF.SpriteView.GUARD : null;
    if (rim) {
      const outline = this.tinted(frame, rim);
      const r = KF.SpriteView.OUTLINE;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.drawImage(outline, x + Math.cos(a) * r, y + Math.sin(a) * r, size, size);
      }
    }
    const art = tint ? this.tinted(frame, tint) : f.alt ? this.recolored(image) : image;
    ctx.drawImage(art, x, y, size, size);
    ctx.restore();
  }

  // Which drawing shows this tick. Everything here is read off the fighter;
  // during hitstop the fighter is frozen, and so its drawing is too.
  poseName(f) {
    const name = this.pose(f);
    // The fist is away as a rocket: the arm ends in its open socket, in every
    // pose that has such a drawing.
    return (f.projectileOut && this.handless?.[name]) || name;
  }

  pose(f) {
    const t = Math.max(1, f.stateFrame);
    switch (f.state) {
      // Thrown back in the hit pose, then flat on the floor once landed.
      case 'ko': return f.grounded ? 'ko' : 'hit';
      case 'hurt': return 'hit';
      case 'block': return 'block';
      // (The pose is struck after the tick's update, so it's first seen on frame 0.)
      case 'win': return f.stateFrame < KF.CONFIG.winPoseDelay ? 'win-ready' : 'win';
      case 'jump': return this.airPose(f);
      case 'punch':
      case 'kick':
      case 'special': return this.attackPose(f, t);
      case 'walk': return this.landing(f) || SpriteView.walkPose(f);
      default: return this.landing(f) || SpriteView.at(IDLE, 1 + (t - 1) % 80);
    }
  }

  // Tucked on the way up, reaching for the floor from the top of the jump.
  airPose(f) {
    return f.vy >= 0 ? 'jump-fall' : 'jump';
  }

  // The crouch as a jump lands, for the first half of the settling ticks.
  landing(f) {
    return f.landFrames > KF.CONFIG.landSquashFrames / 2 ? 'land' : null;
  }

  // `gait` counts up one a tick walking forward and down 0.75 backing away,
  // so the feet keep time with the ground either way.
  static walkPose(f) {
    const gait = f.gait || 0;
    if (gait < 0) return WALK_BACK[Math.floor(wrap(-gait - 0.75, STEP * 4) / STEP)];
    return WALK[Math.floor(wrap(Math.max(1, gait) - 1, STEP * 4) / STEP)];
  }

  attackPose(f, t) {
    const m = f.move;
    if (!m) return 'idle';
    const timeline = f.state === 'special' ? this.timeline : ATTACKS[f.state];
    const ends = { s: m.startup, a: m.startup + m.active, e: m.startup + m.active + m.recovery };
    let name = timeline.at(-1)[0];
    for (const [frame, from, offset = 0] of timeline) {
      if (t <= ends[from] + offset) {
        name = frame;
        break;
      }
    }
    if (name === 'settle') return f.grounded ? 'idle' : this.airPose(f);
    return name;
  }

  static at(loop, tick) {
    return (loop.find(([, until]) => tick <= until) || loop[0])[0];
  }

  // One held drawing, centered on the projectile and mirrored with it.
  drawProjectile(ctx, p) {
    const image = !this.failed && this.images[this.projectile];
    if (!image) {
      KF.views.placeholder.drawProjectile(ctx, p);
      return;
    }
    const { SIZE, SCALE: s } = KF.SpriteView;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(p.dir, 1);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, (-SIZE / 2) * s, (-SIZE / 2) * s, SIZE * s, SIZE * s);
    ctx.restore();
  }

  // The frame as a flat shape of one color (hit-flash outline, afterimages).
  // Made the first time it's needed and kept: only a few frames ever are.
  tinted(frame, color) {
    const key = `${frame} ${color}`;
    this.tints[key] ||= KF.SpriteView.silhouette(this.images[frame], color);
    return this.tints[key];
  }

  // The second of two identical fighters wears a wash of color, so a mirror
  // match can be told apart. Composed on one shared scratch canvas each time
  // it's drawn rather than kept per frame, which would double the art in memory.
  recolored(image) {
    const { SIZE, ALT } = KF.SpriteView;
    const canvas = (KF.SpriteView.scratch ||= document.createElement('canvas'));
    if (canvas.width !== SIZE) canvas.width = canvas.height = SIZE;
    const g = canvas.getContext('2d');
    g.globalCompositeOperation = 'copy';
    g.drawImage(image, 0, 0);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = ALT;
    g.fillRect(0, 0, SIZE, SIZE);
    return canvas;
  }

  // Same shape as the image, filled with one color. Built by compositing rather
  // than reading pixels, so it also works when index.html is opened from disk.
  static silhouette(image, color) {
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const g = canvas.getContext('2d');
    g.drawImage(image, 0, 0);
    g.globalCompositeOperation = 'source-in';
    g.fillStyle = color;
    g.fillRect(0, 0, canvas.width, canvas.height);
    return canvas;
  }
};

function wrap(value, length) {
  return ((value % length) + length) % length;
}

// Source format, from assets/sprites/README.md.
KF.SpriteView.SIZE = 512;           // every PNG is SIZE × SIZE
KF.SpriteView.FOOT_X = 256;         // anchor: between the planted feet...
KF.SpriteView.FOOT_Y = 464;         // ...on the ground line
KF.SpriteView.SOURCE_HEIGHT = 384;  // idle silhouette height in the PNGs
KF.SpriteView.HEIGHT = 150;         // idle height on the stage, in logical px
KF.SpriteView.SCALE = KF.SpriteView.HEIGHT / KF.SpriteView.SOURCE_HEIGHT;
KF.SpriteView.OUTLINE = 3;          // outline thickness (hit flash, guard), in logical px
KF.SpriteView.GUARD = '#63c8ff';    // the outline while blocking
KF.SpriteView.ALT = 'rgba(255, 72, 150, 0.34)'; // the wash on a mirror match's second fighter
KF.SpriteView.FRAMES = SHARED;
KF.SpriteView.SPECIALS = SPECIALS;

KF.views.kurai = new KF.SpriteView('assets/sprites/kurai', { special: 'lightningDash' });
// While its fist flies, the robot punches with the arm that's left: the
// drawings of the open socket from its special stand in for the punch. A shot
// at full range is still out for a few ticks after the move ends, and for
// those it holds the lowered socket rather than standing with both fists on.
// (No walk, jump or kick was drawn with the socket; those show the fist.)
const LOWERED = 'special-recover';
KF.views.robot = new KF.SpriteView('assets/sprites/robot', {
  special: 'rocketFist',
  frames: ['special-recoil'],
  projectile: 'fx/rocket-fist',
  handless: {
    'punch-start': LOWERED, punch: 'special', 'punch-recover': LOWERED,
    idle: LOWERED, 'idle-inhale': LOWERED, 'idle-exhale': LOWERED,
  },
});
KF.views.hana = new KF.SpriteView('assets/sprites/hana', { special: 'pixelHeart', projectile: 'fx/pixel-heart' });
})();
