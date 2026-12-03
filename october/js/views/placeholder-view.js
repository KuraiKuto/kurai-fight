// Placeholder fighter art drawn with canvas primitives.
// Any object with a draw(ctx, fighter) method can replace it: register it in
// KF.views and set `view` on the fighter in config.js. See README.
KF.views = KF.views || {};

// Shared by every view so the flash looks the same whatever the art: steady
// through the impact freeze, then flickering out.
KF.isFlashing = (f) => f.hitFlash > 0 && (f.hitFlash >= 8 || f.hitFlash % 4 < 2);

KF.PlaceholderView = class PlaceholderView {
  // `tint` (optional): draw in that single color (afterimages).
  // The hit flash is a white outline: the body in white, nudged a few px
  // each way, under the normal body.
  draw(ctx, f, tint) {
    if (!tint && KF.isFlashing(f)) {
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        ctx.save();
        ctx.translate(Math.cos(a) * 3, Math.sin(a) * 3);
        this.drawBody(ctx, f, '#fff');
        ctx.restore();
      }
    }
    this.drawBody(ctx, f, tint);
  }

  // `solid`: a single color for the whole body, or null for the palette.
  drawBody(ctx, f, solid) {
    const c = solid
      ? { gi: solid, giShade: solid, skin: solid, skinShade: solid, trim: solid }
      : f.def.palette;

    const j = this.pose(f);
    const shoulder = [j.neck[0], j.neck[1] + 8];

    ctx.save();
    // Local space: origin at the feet, +x is "forward", up is -y.
    ctx.translate(f.x, f.y);
    ctx.scale(f.facing, 1);
    if (f.state === 'ko') {
      // Topple over backwards, sliding forward so the body lies centered on
      // the feet, within the fighter's koHalfWidth.
      const t = Math.min(1, f.stateFrame / 18);
      ctx.translate(74 * t, -22 * t);
      ctx.rotate(-t * Math.PI / 2);
    }

    // Back limbs first, in darker shades, so the body reads with depth.
    this.limb(ctx, [j.hip, ...j.backLeg], 14, c.giShade);
    this.limb(ctx, [shoulder, ...j.backArm], 11, c.skinShade);
    this.dot(ctx, j.backArm[1], 7, c.trim);

    // Torso, belt and head.
    this.limb(ctx, [j.hip, j.neck], 28, c.gi);
    ctx.fillStyle = c.trim;
    ctx.fillRect(j.hip[0] - 15, j.hip[1] - 8, 30, 7);
    this.dot(ctx, j.head, 16, c.skin);
    ctx.fillRect(j.head[0] - 16, j.head[1] - 10, 32, 6); // headband
    this.limb(ctx, [[j.head[0] - 14, j.head[1] - 7], [j.head[0] - 30, j.head[1] - 2 + Math.sin(f.stateFrame * 0.3) * 3]], 4, c.trim);
    if (!solid) this.dot(ctx, [j.head[0] + 8, j.head[1] - 1], 2.2, '#111');

    // Front limbs on top. A projectile special fires the front fist.
    const firing = f.state === 'special' && f.move?.projectile && f.attackPhase !== 'startup';
    const fistGone = firing || (f.projectileOut && (f.state === 'punch' || f.state === 'special'));
    this.limb(ctx, [j.hip, ...j.frontLeg], 15, c.gi);
    this.limb(ctx, [shoulder, ...j.frontArm], 12, c.skin);
    if (!fistGone) this.dot(ctx, j.frontArm[1], 8, c.trim);

    ctx.restore();
  }

  drawProjectile(ctx, p) {
    const c = p.owner.def.palette;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.scale(p.dir, 1);
    this.dot(ctx, [0, 0], 12, c.skin);
    ctx.fillStyle = c.gi;
    ctx.fillRect(4, -10, 7, 20); // knuckles
    ctx.restore();
  }

  // Joint positions in local space. Limbs are [elbow/knee, hand/foot].
  pose(f) {
    const t = f.stateFrame;
    const bob = f.state === 'idle' ? Math.sin(t * 0.12) * 2 : 0;
    const j = {
      hip: [0, -74 + bob],
      neck: [2, -124 + bob],
      head: [5, -142 + bob],
      frontLeg: [[16, -38], [20, 0]],
      backLeg: [[-12, -38], [-20, 0]],
      frontArm: [[18, -104 + bob], [30, -122 + bob]],
      backArm: [[-2, -100 + bob], [16, -116 + bob]],
    };

    if (f.state === 'walk') {
      const s = Math.sin(t * 0.28);
      j.frontLeg = [[16 + s * 8, -38], [20 + s * 14, -Math.max(0, s) * 8]];
      j.backLeg = [[-12 - s * 8, -38], [-20 - s * 14, -Math.max(0, -s) * 8]];
    }

    if (!f.grounded) {
      j.frontLeg = [[22, -54], [10, -24]];
      j.backLeg = [[-2, -50], [-18, -22]];
    }

    if (f.state === 'block') {
      j.frontArm = [[20, -110], [22, -132]]; // forearms up as a guard
      j.backArm = [[12, -106], [14, -128]];
    }

    if (f.state === 'punch' || f.state === 'special') {
      const e = this.extension(f);
      j.neck = [2 + 6 * e, -124];
      j.head = [5 + 8 * e, -142];
      j.frontArm = this.blend(j.frontArm, [[44, -116], [82, -114]], e);
      j.backArm = [[0, -104], [12, -114]];
    }

    if (f.state === 'kick') {
      const e = this.extension(f);
      j.neck = [2 - 10 * e, -122];
      j.head = [5 - 14 * e, -140];
      j.frontLeg = this.blend(j.frontLeg, [[48, -72], [100, -70]], e);
      j.frontArm = [[12, -106], [26, -120]];
    }

    if (f.state === 'hurt' || f.state === 'ko') {
      j.neck = [-12, -120];
      j.head = [-16, -137];
      j.frontArm = [[2, -100], [-6, -84]];
      j.backArm = [[-20, -104], [-30, -92]];
    }

    return j;
  }

  // 0 → 1 during startup, 1 while active, back to 0 over recovery.
  extension(f) {
    const m = f.move;
    if (!m) return 0;
    const t = f.stateFrame;
    if (t <= m.startup) return t / m.startup;
    if (t <= m.startup + m.active) return 1;
    return Math.max(0, 1 - (t - m.startup - m.active) / m.recovery);
  }

  blend(from, to, e) {
    return from.map((p, i) => [p[0] + (to[i][0] - p[0]) * e, p[1] + (to[i][1] - p[1]) * e]);
  }

  limb(ctx, points, width, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
    ctx.stroke();
  }

  dot(ctx, [x, y], r, color) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
};

KF.views.placeholder = new KF.PlaceholderView();
