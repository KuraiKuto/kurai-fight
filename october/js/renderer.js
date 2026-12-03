// World drawing: stage background, fighters and projectiles (delegated to
// their view) and the debug hitbox overlay. Effects draw themselves (effects.js). Coordinates are logical pixels (KF.CONFIG.width × height).
KF.Renderer = class Renderer {
  constructor(ctx) {
    this.ctx = ctx;
    this.skyline = this.makeSkyline();
    // The art lead's arena (assets/arena/README.md). Until it loads, or if it
    // can't, the stage is drawn in code instead. `ready` never rejects.
    this.arena = null;
    this.ready = typeof Image === 'undefined' ? Promise.resolve() : new Promise((resolve) => {
      const image = new Image();
      image.onload = () => {
        this.arena = image;
        resolve();
      };
      image.onerror = () => {
        console.warn(`Could not load ${image.src}; drawing the stage in code instead.`);
        resolve();
      };
      image.src = 'assets/arena/rooftop.png';
    });
  }

  // Fallback stage: deterministic building silhouettes so it looks the same every load.
  makeSkyline() {
    let seed = 7;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const buildings = [];
    for (let x = -20; x < KF.CONFIG.width + 20;) {
      const w = 40 + rand() * 70;
      buildings.push({ x, w, h: 60 + rand() * 150 });
      x += w + 4;
    }
    return buildings;
  }

  drawStage() {
    const { ctx } = this;
    const { width: W, height: H, groundY: G } = KF.CONFIG;

    if (this.arena) {
      // Native size at (0, 0). Underneath, a slightly enlarged copy fills the
      // few pixels that screen shake would otherwise uncover at the edges.
      ctx.drawImage(this.arena, -24, -14, W + 48, H + 28);
      ctx.drawImage(this.arena, 0, 0, W, H);
      return;
    }

    // Oversized fills so screen shake never reveals the canvas edge.
    const sky = ctx.createLinearGradient(0, 0, 0, G);
    sky.addColorStop(0, '#141530');
    sky.addColorStop(0.6, '#5a2a52');
    sky.addColorStop(1, '#f07b4f');
    ctx.fillStyle = sky;
    ctx.fillRect(-20, -20, W + 40, G + 20);

    ctx.fillStyle = 'rgba(255, 196, 120, 0.85)';
    ctx.beginPath();
    ctx.arc(W / 2, G - 120, 80, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#26162f';
    for (const b of this.skyline) ctx.fillRect(b.x, G - 40 - b.h, b.w, b.h + 40);

    const floor = ctx.createLinearGradient(0, G, 0, H);
    floor.addColorStop(0, '#4a3434');
    floor.addColorStop(1, '#1c1414');
    ctx.fillStyle = floor;
    ctx.fillRect(-20, G, W + 40, H - G + 20);

    ctx.strokeStyle = 'rgba(0, 0, 0, 0.25)';
    ctx.lineWidth = 2;
    for (let i = -8; i <= 8; i++) {
      ctx.beginPath();
      ctx.moveTo(W / 2 + i * 70, G);
      ctx.lineTo(W / 2 + i * 160, H + 20);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(240, 176, 122, 0.5)';
    ctx.fillRect(-20, G, W + 40, 2);
  }

  drawFighter(fighter) {
    this.drawShadow(fighter);
    const view = KF.views[fighter.def.view] || KF.views.placeholder;
    view.draw(this.ctx, fighter);
  }

  // The shadow stays on the floor and shrinks as the fighter rises.
  drawShadow(f) {
    const { ctx } = this;
    const { groundY } = KF.CONFIG;
    const lift = 1 - Math.min(1, (groundY - f.y) / 200) * 0.5;
    const lying = f.state === 'ko' && f.grounded;
    const halfWidth = lying ? (f.def.koHalfWidth || 60) * 0.85 : 42;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(f.x, groundY + 2, halfWidth * lift, 9 * lift, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Exhaust and shadow here; the owner's view draws the projectile itself.
  drawProjectile(p) {
    const { ctx } = this;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
    ctx.beginPath();
    ctx.ellipse(p.x, KF.CONFIG.groundY + 2, 16, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    KF.Effects.drawExhaust(ctx, p);
    const view = KF.views[p.owner.def.view] || KF.views.placeholder;
    (view.drawProjectile ? view : KF.views.placeholder).drawProjectile(ctx, p);
  }

  // Toggle with the ` key: green hurtboxes, red active hitboxes, state names.
  drawDebug(fighters, projectiles) {
    const { ctx } = this;
    ctx.lineWidth = 2;
    ctx.font = '12px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    for (const f of fighters) {
      const hurt = f.hurtbox;
      ctx.strokeStyle = 'rgba(80, 255, 120, 0.9)';
      ctx.strokeRect(hurt.x, hurt.y, hurt.w, hurt.h);
      const hit = f.hitbox;
      if (hit) {
        ctx.fillStyle = 'rgba(255, 60, 60, 0.5)';
        ctx.fillRect(hit.x, hit.y, hit.w, hit.h);
      }
      ctx.fillStyle = '#fff';
      ctx.fillText(`${f.state} ${f.stateFrame}`, hurt.x, hurt.y - 8);
    }
    ctx.fillStyle = 'rgba(255, 60, 60, 0.5)';
    for (const p of projectiles) {
      const hit = p.hitbox;
      ctx.fillRect(hit.x, hit.y, hit.w, hit.h);
    }
  }
};
