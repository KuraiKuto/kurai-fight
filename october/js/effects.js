// Visual effects drawn in code: hit and block sparks, the specials' lightning
// and rocket exhaust, afterimages, smoke and dust. Nothing here changes the
// fight. The game calls update() once per tick, including during hitstop, so
// sparks keep animating while the fighters are frozen.
// Wrapped in a function so the helpers below don't become globals.
(() => {
const TEAL = '#2fe0d6'; // Kurai's lightning

KF.Effects = class Effects {
  constructor() {
    this.items = [];
  }

  reset() {
    this.items = [];
  }

  add(item) {
    this.items.push({ age: 0, ...item });
  }

  update() {
    for (const e of this.items) {
      e.age++;
      if (e.type === 'smoke') {
        e.x += e.vx;
        e.y += e.vy;
        e.r += e.grow;
      }
      for (const p of e.parts || []) {
        p.x += p.vx;
        p.y += p.vy;
        p.vx *= p.drag;
        p.vy = p.vy * p.drag + p.gravity;
      }
    }
    this.items = this.items.filter((e) => e.age < e.life);
  }

  // --- Spawning -------------------------------------------------------------

  // Where an attack connects. `dir` is the direction the hit pushes (+1 = right).
  // Styles: 'hit', 'block', 'lightning' (Kurai's special), 'explosion' (rocket fist).
  spark(style, x, y, dir, scale = 1) {
    const forward = dir > 0 ? 0 : Math.PI;
    const e = { type: 'spark', style, x, y, dir, scale, spin: Math.random() * Math.PI };

    if (style === 'block') {
      // Sparks glance off the guard back toward the attacker.
      e.life = 14;
      e.parts = particles(7, x, y, forward + Math.PI, 1.6, 3, 7, { drag: 0.9, gravity: 0.35, color: '#d6f1ff', width: 2 });
    } else if (style === 'lightning') {
      e.life = 16;
      e.bolts = Array.from({ length: 6 }, (_, i) => ({ angle: (i / 6) * Math.PI * 2 + rand(-0.3, 0.3), len: rand(40, 70) }));
      e.parts = particles(8, x, y, forward, 2.6, 4, 10, { drag: 0.8, gravity: 0, color: '#c8fffa', width: 3 });
    } else if (style === 'explosion') {
      e.life = 22;
      e.blobs = Array.from({ length: 6 }, () => ({ dx: rand(-12, 12), dy: rand(-12, 10), r: rand(10, 20) }));
      e.parts = particles(10, x, y, forward, Math.PI * 2, 3, 8, { drag: 0.88, gravity: 0.3, color: '#ffb347', width: 3 });
      for (let i = 0; i < 4; i++) this.smoke(x + rand(-10, 10), y + rand(-8, 8), rand(-0.6, 0.6), rand(-1, -0.3), [90, 84, 88], 0.6, 34);
    } else {
      e.life = 14;
      e.parts = particles(9, x, y, forward, 2.4, 4, 10, { drag: 0.8, gravity: 0, color: '#fff3b0', width: 3 });
    }
    this.add(e);
  }

  smoke(x, y, vx, vy, color, alpha, life, r = 5) {
    this.add({ type: 'smoke', x, y, vx, vy, r, grow: 0.4, color, alpha, life });
  }

  bolt(x1, y1, x2, y2, width = 2.5, life = 4) {
    this.add({ type: 'bolt', x1, y1, x2, y2, width, life });
  }

  // Ongoing effects for a fighter doing a special. Called every tick the
  // fighters move (not during hitstop).
  fighterFx(f) {
    const m = f.move;
    if (f.state !== 'special' || !m) return;
    const phase = f.attackPhase;

    if (m.dashSpeed) {
      if (phase === 'startup') {
        this.crackle(f);
      } else if (phase === 'active' && !f.moveHasHit) {
        if (f.stateFrame % 2 === 0) this.add({ type: 'ghost', snap: KF.Effects.snapshot(f), tint: TEAL, life: 10 });
        // Lightning streaming out behind him.
        for (let i = 0; i < 2; i++) {
          const y = f.y - rand(24, 120);
          const x2 = f.x - f.facing * rand(10, 30);
          this.bolt(x2 - f.facing * rand(50, 110), y + rand(-12, 12), x2, y, 3);
        }
        this.crackle(f);
      }
    } else if (m.projectile && phase === 'startup' && f.stateFrame % 3 === 0) {
      // Steam venting from the robot's back while it charges.
      this.smoke(f.x - f.facing * 28, f.y - 96, -f.facing * rand(0.3, 1), -rand(0.6, 1.2), [235, 235, 240], 0.7, 22, 4);
    }
  }

  // Short bolts flickering over a fighter's body.
  crackle(f) {
    const x = f.x + f.facing * rand(-30, 40);
    const y = f.y - rand(20, 130);
    const a = rand(0, Math.PI * 2);
    const len = rand(14, 30);
    this.bolt(x, y, x + Math.cos(a) * len, y + Math.sin(a) * len, 2, 3);
  }

  projectileFx(p) {
    if (p.age % 2 === 0) this.smoke(p.x - p.dir * 26, p.y + rand(-4, 4), -p.dir * 0.4, -0.15, [200, 200, 205], 0.55, 24, 4);
  }

  launch(p) {
    this.spark('explosion', p.x - p.dir * 10, p.y, p.dir, 0.5);
  }

  fizzle(p) {
    this.spark('explosion', p.x, p.y, p.dir, 0.7);
  }

  // Dust kicked up along the body when a knocked-out fighter hits the floor.
  koLanding(f) {
    const half = f.def.koHalfWidth || 60;
    for (let i = 0; i < 8; i++) {
      const side = i % 2 ? 1 : -1;
      const x = f.x + side * rand(0.1, 1) * half;
      this.smoke(x, f.y - 4, side * rand(0.5, 1.8), -rand(0.2, 0.7), [170, 140, 120], 0.55, 28, rand(6, 10));
    }
  }

  // --- Drawing --------------------------------------------------------------

  // Afterimages go behind the fighters; everything else in front.
  drawBehind(ctx) {
    for (const e of this.items) if (e.type === 'ghost') this.drawGhost(ctx, e);
  }

  drawFront(ctx) {
    for (const e of this.items) {
      if (e.type === 'smoke') this.drawSmoke(ctx, e);
      else if (e.type === 'bolt') drawBolt(ctx, e.x1, e.y1, e.x2, e.y2, 1 - e.age / e.life, e.width);
      else if (e.type === 'spark') this.drawSpark(ctx, e);
    }
  }

  drawGhost(ctx, e) {
    const view = KF.views[e.snap.def.view] || KF.views.placeholder;
    ctx.save();
    ctx.globalAlpha = 0.55 * (1 - e.age / e.life);
    ctx.globalCompositeOperation = 'lighter';
    view.draw(ctx, e.snap, e.tint);
    ctx.restore();
  }

  drawSmoke(ctx, e) {
    const [r, g, b] = e.color;
    ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${e.alpha * (1 - e.age / e.life)})`;
    ctx.beginPath();
    ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
    ctx.fill();
  }

  drawSpark(ctx, e) {
    const { x, y, scale: s, age } = e;
    const t = age / e.life;
    ctx.save();

    if (e.style === 'block') {
      if (age < 3) circle(ctx, x, y, 16 * s, 'rgba(255, 255, 255, 0.85)');
      // A shield arc bulging toward the attacker.
      const R = s * (24 + 18 * t);
      const toward = e.dir > 0 ? Math.PI : 0;
      const cx = x + e.dir * 12;
      ctx.lineCap = 'round';
      ctx.strokeStyle = `rgba(110, 195, 255, ${1 - t})`;
      ctx.lineWidth = 8 * (1 - t) + 1;
      ctx.beginPath();
      ctx.arc(cx, y, R, toward - 1.1, toward + 1.1);
      ctx.stroke();
      ctx.strokeStyle = `rgba(255, 255, 255, ${1 - t})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, y, R, toward - 0.9, toward + 0.9);
      ctx.stroke();
    } else if (e.style === 'explosion') {
      ctx.strokeStyle = `rgba(255, 220, 150, ${1 - t})`;
      ctx.lineWidth = 4 * (1 - t) + 0.5;
      ctx.beginPath();
      ctx.arc(x, y, s * (10 + 44 * t), 0, Math.PI * 2);
      ctx.stroke();
      // Fireballs cool from white through yellow and orange to smoke.
      const color = age < 3 ? '255, 255, 255' : age < 7 ? '255, 214, 80' : age < 12 ? '255, 128, 32' : '110, 96, 96';
      for (const b of e.blobs) {
        circle(ctx, x + b.dx * s * (1 + t), y + b.dy * s * (1 + t), b.r * s * (0.5 + t), `rgba(${color}, ${1 - t * t})`);
      }
    } else {
      const lightning = e.style === 'lightning';
      if (age < (lightning ? 4 : 3)) {
        circle(ctx, x, y, (lightning ? 36 : 28) * s, lightning ? 'rgba(200, 255, 250, 0.9)' : 'rgba(255, 255, 255, 0.9)');
      }
      if (age < 9) {
        const k = 1 - (1 - age / 9) ** 2; // ease out
        const R = s * (18 + 22 * k);
        ctx.globalAlpha = 1 - age / 9;
        star(ctx, x, y, 10, R, R * 0.42, e.spin, lightning ? TEAL : '#ffd23f');
        star(ctx, x, y, 10, R * 0.6, R * 0.25, e.spin, '#fff');
        ctx.globalAlpha = 1;
      }
      if (lightning && age < 10) {
        for (const b of e.bolts) {
          const len = b.len * s * (0.6 + 0.4 * age / 10);
          drawBolt(ctx, x, y, x + Math.cos(b.angle) * len, y + Math.sin(b.angle) * len, 1 - age / 10, 3);
        }
      }
    }

    // Flying sparks: short streaks along their velocity.
    ctx.lineCap = 'round';
    for (const p of e.parts) {
      ctx.strokeStyle = p.color;
      ctx.globalAlpha = 1 - t;
      ctx.lineWidth = p.width * s;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 1.8, p.y - p.vy * 1.8);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Rocket flame behind a projectile, drawn just before the projectile itself.
  static drawExhaust(ctx, p) {
    const len = 34 * rand(0.8, 1.2);
    ctx.save();
    ctx.translate(p.x - p.dir * 12, p.y);
    ctx.scale(p.dir, 1);
    flame(ctx, len, 11, 'rgba(255, 120, 30, 0.85)');
    flame(ctx, len * 0.65, 7, 'rgba(255, 214, 90, 0.95)');
    flame(ctx, len * 0.3, 4, '#fff');
    ctx.restore();
  }

  // The fields a view reads, frozen at this tick (for afterimages).
  static snapshot(f) {
    return {
      x: f.x, y: f.y, facing: f.facing, state: f.state, stateFrame: f.stateFrame,
      attackPhase: f.attackPhase, grounded: f.grounded, move: f.move,
      hitFlash: 0, landFrames: 0, def: f.def,
    };
  }
};

function rand(min, max) {
  return min + Math.random() * (max - min);
}

// `n` particles fanning out around `angle` (radians) within `spread`.
function particles(n, x, y, angle, spread, minSpeed, maxSpeed, style) {
  return Array.from({ length: n }, () => {
    const a = angle + rand(-spread / 2, spread / 2);
    const v = rand(minSpeed, maxSpeed);
    return { x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ...style };
  });
}

function circle(ctx, x, y, r, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function star(ctx, x, y, points, outer, inner, rotation, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 ? inner : outer;
    const a = rotation + (i / (points * 2)) * Math.PI * 2;
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
  ctx.fill();
}

// Teardrop pointing backward (-x) from the origin.
function flame(ctx, len, half, color) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -half);
  ctx.quadraticCurveTo(-len * 0.5, -half, -len, 0);
  ctx.quadraticCurveTo(-len * 0.5, half, 0, half);
  ctx.closePath();
  ctx.fill();
}

// A jagged teal bolt with a white core. The zigzag is re-rolled every frame,
// so it flickers.
function drawBolt(ctx, x1, y1, x2, y2, alpha, width) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const points = [[x1, y1]];
  const segments = 5;
  for (let i = 1; i < segments; i++) {
    const off = rand(-0.18, 0.18) * len;
    points.push([x1 + (dx * i) / segments + nx * off, y1 + (dy * i) / segments + ny * off]);
  }
  points.push([x2, y2]);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const [w, color] of [[width * 3, `rgba(47, 224, 214, ${alpha * 0.35})`], [width * 1.4, `rgba(47, 224, 214, ${alpha})`], [width * 0.6, `rgba(235, 255, 253, ${alpha})`]]) {
    ctx.lineWidth = w;
    ctx.strokeStyle = color;
    ctx.beginPath();
    for (const [px, py] of points) ctx.lineTo(px, py);
    ctx.stroke();
  }
  ctx.restore();
}
})();
