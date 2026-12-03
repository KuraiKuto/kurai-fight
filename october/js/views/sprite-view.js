// Fighter art from single-pose PNGs (format in assets/sprites/README.md).
// Every pose is a 512×512 canvas with the feet at (256, 464). The static
// poses get some life from small transforms around the feet: breathing on
// idle, a bounce on walk, a squash on landing, a white outline for the hit
// flash, a crouch before a special and a lean during it.
// Until every pose has loaded, or if any of them fails, the fighter is drawn
// with the placeholder view instead.
//
// Options:
//   fist: { x, y, w, h }  the punching fist in punch.png, in canvas pixels. It
//                         is cut off the arm while it flies as a projectile
//                         and drawn as the projectile (see rocketFist in config.js).
KF.SpriteView = class SpriteView {
  constructor(dir, options = {}) {
    this.dir = dir;
    this.fist = options.fist || null;
    this.poses = {};      // pose name → { image, silhouettes: { color → canvas } }
    this.loaded = false;
    // Settles once every image has loaded or one has failed; main.js waits on it.
    const names = [...new Set(Object.values(KF.SpriteView.POSE_FOR_STATE))];
    this.ready = Promise.all(names.map((name) => this.load(name)))
      .then(() => { this.loaded = true; })
      .catch((err) => console.warn(`${err.message}; drawing this fighter with the placeholder view.`));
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
        try {
          this.poses[name] = { image, silhouettes: { '#fff': KF.SpriteView.silhouette(image, '#fff') } };
          resolve();
        } catch (err) {
          reject(err); // otherwise `ready` would never settle and the game wouldn't start
        }
      };
      image.onerror = () => reject(new Error(`Could not load ${image.src}`));
      image.src = `${this.dir}/${name}.png`;
    });
  }

  // `tint` (optional): draw the pose as a flat silhouette of that color (afterimages).
  draw(ctx, f, tint) {
    const pose = this.loaded && this.poses[this.poseName(f)];
    if (!pose) {
      KF.views.placeholder.draw(ctx, f, tint);
      return;
    }

    const { SIZE, FOOT_X, FOOT_Y, SOURCE_HEIGHT, HEIGHT } = KF.SpriteView;
    const s = HEIGHT / SOURCE_HEIGHT;
    const m = this.motion(f);
    const flash = !tint && KF.isFlashing(f);
    ctx.save();
    // Local space: origin at the feet, +x is "forward", up is -y.
    ctx.translate(f.x, f.y - m.lift);
    ctx.scale(f.facing, 1);
    ctx.rotate(m.angle);
    ctx.scale(m.sx, m.sy);
    ctx.imageSmoothingQuality = 'high';

    // The fist has flown off as a rocket: draw the arm without it, in the
    // special itself and in any punch thrown until the rocket is gone.
    const firing = f.state === 'special' && f.move?.projectile && f.attackPhase !== 'startup';
    const fistGone = this.fist && this.poseName(f) === 'punch' && (firing || f.projectileOut);
    if (fistGone) {
      ctx.beginPath();
      ctx.rect(-FOOT_X * s, -FOOT_Y * s, this.fist.x * s, SIZE * s);
      ctx.clip();
    }
    const x = -FOOT_X * s;
    const y = -FOOT_Y * s;
    if (flash) {
      // Hit flash: a white outline around the normal art. The silhouette is
      // stamped around the pose at a few px, then the pose goes on top.
      const outline = this.silhouette(pose, '#fff');
      const r = KF.SpriteView.OUTLINE;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.drawImage(outline, x + Math.cos(a) * r, y + Math.sin(a) * r, SIZE * s, SIZE * s);
      }
    }
    ctx.drawImage(tint ? this.silhouette(pose, tint) : pose.image, x, y, SIZE * s, SIZE * s);
    if (fistGone && !tint) {
      // Dark socket where the fist was.
      const { x, y, h } = this.fist;
      ctx.fillStyle = '#2a2c33';
      ctx.beginPath();
      ctx.ellipse((x - FOOT_X) * s, (y + h / 2 - FOOT_Y) * s, 3, h * s * 0.32, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  poseName(f) {
    // Tumbling in the hit pose, then flat on the floor once landed.
    if (f.state === 'ko') return f.grounded ? 'ko' : 'hit';
    // Specials wind up from the guard, then strike in the punch pose.
    if (f.state === 'special' && f.attackPhase === 'startup') return 'idle';
    return KF.SpriteView.POSE_FOR_STATE[f.state];
  }

  silhouette(pose, color) {
    pose.silhouettes[color] ||= KF.SpriteView.silhouette(pose.image, color);
    return pose.silhouettes[color];
  }

  // The rocket fist: the fist cut out of punch.png, centered on the projectile.
  drawProjectile(ctx, p) {
    const pose = this.loaded && this.fist && this.poses.punch;
    if (!pose) {
      KF.views.placeholder.drawProjectile(ctx, p);
      return;
    }
    const { x, y, w, h } = this.fist;
    const s = KF.SpriteView.HEIGHT / KF.SpriteView.SOURCE_HEIGHT;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(p.dir, 1);
    ctx.rotate(Math.sin(p.age * 0.8) * 0.05); // a little wobble in flight
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(pose.image, x, y, w, h, (-w / 2) * s, (-h / 2) * s, w * s, h * s);
    ctx.restore();
  }

  // Lift (px), rotation and squash/stretch, all applied around the feet so
  // they stay planted on the floor.
  motion(f) {
    const t = f.stateFrame;
    const m = { lift: 0, angle: 0, sx: 1, sy: 1 };

    if (f.state === 'idle') {
      const breath = Math.sin(t * (2 * Math.PI / 80)); // one breath every 80 ticks
      m.sy = 1 + 0.018 * breath;
      m.sx = 1 - 0.008 * breath;
    } else if (f.state === 'walk') {
      const step = Math.abs(Math.sin(t * (Math.PI / 16))); // one step every 16 ticks
      m.lift = 4 * step;
      m.sy = 0.98 + 0.04 * step;
      m.sx = 1.01 - 0.02 * step;
    } else if (f.state === 'block') {
      m.angle = -0.06; // braced, leaning away from the hit
      m.sy = 0.97;
    } else if (f.state === 'ko' && !f.grounded) {
      // Thrown backwards; ko.png takes over, already flat, on landing.
      m.angle = -Math.min(1, t / 12) * 0.45;
      return m;
    } else if (f.state === 'special' && f.move) {
      const sp = f.move;
      if (f.attackPhase === 'startup') {
        const k = t / sp.startup; // crouch down to spring
        m.sy = 1 - 0.07 * k;
        m.sx = 1 + 0.05 * k;
        if (sp.projectile) m.angle = Math.sin(t * 2.5) * 0.02; // rumble
      } else if (sp.dashSpeed) {
        const k = f.attackPhase === 'active' ? 1 : Math.max(0, 1 - (t - sp.startup - sp.active) / 8);
        m.angle = 0.14 * k; // lean into the dash
        m.sx = 1 + 0.06 * k;
      } else if (sp.projectile) {
        m.angle = -0.12 * Math.max(0, 1 - (t - sp.startup) / 10); // recoil
      }
    }

    if (f.landFrames > 0) {
      const k = f.landFrames / KF.CONFIG.landSquashFrames;
      m.sy *= 1 - 0.12 * k;
      m.sx *= 1 + 0.08 * k;
    }
    return m;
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

// Source format, from assets/sprites/README.md.
KF.SpriteView.SIZE = 512;           // every PNG is SIZE × SIZE
KF.SpriteView.FOOT_X = 256;         // anchor: between the planted feet...
KF.SpriteView.FOOT_Y = 464;         // ...on the ground line
KF.SpriteView.SOURCE_HEIGHT = 384;  // idle silhouette height in the PNGs
KF.SpriteView.HEIGHT = 150;         // idle height on the stage, in logical px
KF.SpriteView.OUTLINE = 3;          // hit-flash outline thickness, in logical px

// Default pose per state; poseName() refines K.O. and specials.
KF.SpriteView.POSE_FOR_STATE = {
  idle: 'idle', walk: 'walk', jump: 'jump', punch: 'punch', kick: 'kick',
  special: 'punch', hurt: 'hit', block: 'idle', ko: 'ko',
};

KF.views.kurai = new KF.SpriteView('assets/sprites/kurai');
// Its center, mapped to the stage, is rocketFist.projectile.x/y in config.js:
// (460 - 256, 271 - 464) × 150/384 ≈ (80, -75).
KF.views.robot = new KF.SpriteView('assets/sprites/robot', { fist: { x: 420, y: 232, w: 80, h: 78 } });
