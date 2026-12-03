// Match flow, fixed-timestep loop, hit detection and fighter separation.
//
// Phases: intro (READY?) → fight → ko (banner + slow motion) → over (results screen)
// plus title, where the fighters idle behind the title screen (main.js shows it).
// `mode` is 1 (the computer plays P2, see cpu.js) or 2 (two players, one keyboard).
KF.Game = class Game {
  constructor(canvas, koScreen) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.koScreen = koScreen;
    this.keyboard = new KF.Keyboard();
    this.renderer = new KF.Renderer(this.ctx);
    this.hud = new KF.Hud();
    this.effects = new KF.Effects();
    this.fighters = KF.PLAYERS.map((p) => new KF.Fighter(KF.FIGHTERS[p.fighter]));
    this.projectiles = [];
    this.wins = [0, 0];
    this.mode = 2;
    this.cpu = null;               // created on the first 1 PLAYER match, then kept so it remembers how you did
    this.debug = false;

    this.accumulator = 0;
    this.lastTime = 0;
    this.frame = this.frame.bind(this);
    this.startRound();
  }

  start() {
    requestAnimationFrame(this.frame);
  }

  startRound() {
    const { width, roundSeconds, tickRate } = KF.CONFIG;
    this.fighters[0].reset(width * 0.3, 1);
    this.fighters[1].reset(width * 0.7, -1);
    this.projectiles = [];
    this.effects.reset();
    this.timeFrames = roundSeconds * tickRate;
    this.hitstop = 0;
    this.shake = 0;
    this.result = null;
    this.hud.reset(this.fighters);
    if (this.cpu) this.cpu.newRound();
    this.koScreen.hide();
    this.setPhase('intro');
  }

  rematch() {
    if (this.phase === 'over') this.startRound();
  }

  // From the title screen: a fresh match, scores at zero.
  newMatch(mode) {
    this.mode = mode;
    if (mode === 1) this.cpu ||= new KF.Cpu();
    this.wins = [0, 0];
    this.startRound();
  }

  // Back to the title screen: the fighters idle on the empty stage.
  showTitle() {
    this.startRound();
    this.setPhase('title');
  }

  setPhase(phase) {
    this.phase = phase;
    this.phaseFrame = 0;
  }

  frame(now) {
    const { step, koSlowMoFrames } = KF.CONFIG;
    // Clamp long gaps (tab switch, breakpoint) so we don't fast-forward the fight.
    let elapsed = this.lastTime ? Math.min((now - this.lastTime) / 1000, 0.1) : 0;
    this.lastTime = now;
    if (this.phase === 'ko' && this.result.reason === 'KO' && this.phaseFrame < koSlowMoFrames) {
      elapsed *= 0.35;
    }

    this.accumulator += elapsed;
    // The small tolerance avoids skipping a tick when a 60 Hz frame arrives a hair early.
    while (this.accumulator >= step * 0.98) {
      this.tick();
      this.accumulator -= step;
    }

    this.resize();
    this.render();
    requestAnimationFrame(this.frame);
  }

  tick() {
    this.phaseFrame++;
    this.hud.update(this.fighters);
    this.effects.update();
    if (this.shake > 0) this.shake--;
    // During hitstop nothing moves, and key presses stay queued until it ends.
    if (this.hitstop > 0) {
      this.hitstop--;
      return;
    }

    const fighting = this.phase === 'fight';
    const inputs = fighting ? this.readInputs() : [KF.Keyboard.IDLE, KF.Keyboard.IDLE];
    this.keyboard.endTick();

    const [a, b] = this.fighters;
    a.update(inputs[0], b);
    b.update(inputs[1], a);
    for (const f of this.fighters) this.handleEvents(f);
    this.updateProjectiles();
    if (fighting) this.resolveHits();
    this.removeProjectiles();
    this.separate();
    for (const f of this.fighters) this.effects.fighterFx(f);
    this.updatePhase();
  }

  handleEvents(f) {
    for (const e of f.events) {
      if (e.type === 'fire') {
        const p = new KF.Projectile(f, e.move);
        this.projectiles.push(p);
        this.effects.launch(p);
      } else if (e.type === 'land' && f.state === 'ko') {
        this.effects.koLanding(f);
        this.shake = Math.max(this.shake, 4);
      }
    }
    f.events.length = 0;
  }

  // P1 is always the keyboard. In 1 PLAYER mode they may use either set of
  // keys, and the computer plays P2.
  readInputs() {
    const [p1, p2] = KF.PLAYERS.map((p) => this.keyboard.read(p.controls));
    if (this.mode !== 1) return [p1, p2];
    const [a, b] = this.fighters;
    return [KF.Keyboard.merge(p1, p2), this.cpu.read(b, a, this)];
  }

  updateProjectiles() {
    for (const p of this.projectiles) {
      p.update();
      this.effects.projectileFx(p);
    }
  }

  // Drop projectiles that hit something, flew their full range or left the screen.
  removeProjectiles() {
    const { width } = KF.CONFIG;
    for (const p of this.projectiles) {
      if (!p.alive) continue;
      if (p.spent) {
        this.effects.fizzle(p);
        p.alive = false;
      } else if (p.x < -60 || p.x > width + 60) {
        p.alive = false;
      }
    }
    this.projectiles = this.projectiles.filter((p) => p.alive);
    for (const f of this.fighters) f.projectileOut = this.projectiles.some((p) => p.owner === f);
  }

  // Find every contact this tick (melee and projectiles) before applying any,
  // so simultaneous hits trade instead of the first one cancelling the others.
  resolveHits() {
    const [a, b] = this.fighters;
    const hits = [];
    for (const [attacker, defender] of [[a, b], [b, a]]) {
      const hitbox = this.connects(attacker, defender);
      if (hitbox) hits.push({ attacker, defender, move: attacker.move, hitbox, dir: attacker.facing });
    }
    for (const p of this.projectiles) {
      const defender = this.fighters.find((f) => f !== p.owner);
      if (p.alive && defender.state !== 'ko' && overlaps(p.hitbox, defender.hurtbox)) {
        hits.push({ attacker: p.owner, defender, move: p.move, hitbox: p.hitbox, dir: p.dir, projectile: p });
      }
    }

    for (const { attacker, defender, move, hitbox, dir, projectile } of hits) {
      if (projectile) projectile.alive = false;
      else attacker.moveHasHit = true;
      this.applyHit(attacker, defender, move, hitbox, dir);
    }
  }

  // The attacker's hitbox if it touches the defender this tick, else null.
  connects(attacker, defender) {
    const hit = attacker.hitbox;
    return hit && defender.state !== 'ko' && overlaps(hit, defender.hurtbox) ? hit : null;
  }

  // Melee and projectile hits both land here. `hitbox` is what touched the
  // defender, `dir` the direction the hit pushes (+1 = right).
  applyHit(attacker, defender, move, hitbox, dir) {
    const { hitstopFrames, blockstopFrames } = KF.CONFIG;
    const contact = intersection(hitbox, defender.hurtbox);
    const x = contact.x + contact.w / 2;
    const y = contact.y + contact.h / 2;

    if (defender.canBlock(dir)) {
      defender.blockHit(move, dir);
      this.effects.spark('block', x, y, dir);
      this.hitstop = Math.max(this.hitstop, blockstopFrames);
      this.shake = Math.max(this.shake, 2);
    } else {
      defender.takeHit(move, dir);
      this.effects.spark(move.spark || 'hit', x, y, dir, move.damage >= 10 ? 1.3 : 1);
      this.hitstop = hitstopFrames;
      this.shake = move.damage >= 10 ? 8 : 5;
    }
  }

  // Fighters can't walk through each other, or off the stage.
  separate() {
    const [a, b] = this.fighters;
    const { width, stageMargin, wallPadding, koWallSlide } = KF.CONFIG;
    const minDist = (a.def.width + b.def.width) / 2;
    // A knocked-out body doesn't push: the winner can stand over it.
    const bothUp = a.state !== 'ko' && b.state !== 'ko';
    const stacked = bothUp && a.y - a.def.height < b.y && b.y - b.def.height < a.y;
    const side = b.x !== a.x ? Math.sign(b.x - a.x) : a.facing; // which side of a is b on
    // The pushbox stays on stage, and so does the art behind a cornered fighter.
    const minX = (f) => Math.max(stageMargin + f.def.width / 2, wallPadding + (f.def.backReach || 0));
    const maxX = (f) => width - minX(f);

    if (stacked) {
      const overlap = minDist - Math.abs(b.x - a.x);
      if (overlap > 0) {
        a.x -= (side * overlap) / 2;
        b.x += (side * overlap) / 2;
      }
    }

    for (const f of this.fighters) f.x = Math.min(maxX(f), Math.max(minX(f), f.x));

    // If one fighter is pinned against a wall, push the other one out instead.
    if (stacked && Math.abs(b.x - a.x) < minDist) {
      const bAtWall = side > 0 ? b.x >= maxX(b) - 0.5 : b.x <= minX(b) + 0.5;
      if (bAtWall) a.x = b.x - side * minDist;
      else b.x = a.x + side * minDist;
    }

    // A K.O. body lies flat across both sides of its feet, so it needs more room
    // from the wall than a standing fighter. Stop it at the wall and ease it
    // back over a few ticks (no visible snap), so it lands fully on screen.
    for (const f of this.fighters) {
      if (f.state !== 'ko') continue;
      const edge = stageMargin + (f.def.koHalfWidth || f.def.width / 2);
      const target = Math.min(width - edge, Math.max(edge, f.x));
      const gap = target - f.x;
      if (gap === 0) continue;
      if (Math.sign(f.vx) === -Math.sign(gap)) f.vx = 0;
      f.x += Math.max(-koWallSlide, Math.min(koWallSlide, gap));
    }
  }

  updatePhase() {
    const { introFrames, koDelayFrames } = KF.CONFIG;
    if (this.phase === 'intro') {
      if (this.phaseFrame >= introFrames) this.setPhase('fight');
    } else if (this.phase === 'fight') {
      if (this.fighters.some((f) => f.health <= 0)) {
        this.endRound('KO');
      } else if (--this.timeFrames <= 0) {
        this.timeFrames = 0;
        this.endRound('TIME');
      }
    } else if (this.phase === 'ko' && this.phaseFrame >= koDelayFrames) {
      this.setPhase('over');
      this.koScreen.show(this.result, this.fighters, this.wins, this.mode);
    }
  }

  endRound(reason) {
    const [a, b] = this.fighters;
    const winner = a.health === b.health ? null : a.health > b.health ? 0 : 1;
    if (winner !== null) this.wins[winner]++;
    this.result = { reason, winner, double: reason === 'KO' && winner === null };
    // Attacks already under way finish, but nothing new starts after the bell.
    for (const f of this.fighters) f.clearBuffer();
    if (this.mode === 1) this.cpu.roundOver(this.result);
    this.setPhase('ko');
  }

  // Match the canvas backing store to its on-screen size so it stays sharp on
  // high-DPI screens; drawing code always uses logical coordinates.
  resize() {
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.scale = w / KF.CONFIG.width;
  }

  render() {
    const { ctx } = this;
    ctx.setTransform(this.scale, 0, 0, this.scale, 0, 0);

    ctx.save();
    if (this.shake > 0) {
      ctx.translate((Math.random() - 0.5) * this.shake * 1.5, (Math.random() - 0.5) * this.shake * 1.5);
    }
    this.renderer.drawStage();
    this.effects.drawBehind(ctx);
    // Draw an attacking fighter on top so their limbs aren't hidden.
    const order = [...this.fighters].sort((p, q) => (p.move ? 1 : 0) - (q.move ? 1 : 0));
    for (const f of order) this.renderer.drawFighter(f);
    for (const p of this.projectiles) this.renderer.drawProjectile(p);
    this.effects.drawFront(ctx);
    if (this.debug) this.renderer.drawDebug(this.fighters, this.projectiles);
    ctx.restore();

    if (this.phase === 'title') return; // the title screen covers the stage
    this.hud.draw(ctx, this);
    const banner = this.bannerText();
    if (banner) this.hud.drawBanner(ctx, banner, this.phaseFrame);
  }

  bannerText() {
    if (this.phase === 'intro') return 'READY?';
    if (this.phase === 'fight' && this.phaseFrame < 45) return 'FIGHT!';
    if (this.phase === 'ko') {
      if (this.result.reason === 'TIME') return 'TIME!';
      return this.result.double ? 'DOUBLE K.O.' : 'K.O.';
    }
    return null;
  }
};

function overlaps(r1, r2) {
  return r1.x < r2.x + r2.w && r2.x < r1.x + r1.w && r1.y < r2.y + r2.h && r2.y < r1.y + r1.h;
}

function intersection(r1, r2) {
  const x = Math.max(r1.x, r2.x);
  const y = Math.max(r1.y, r2.y);
  return { x, y, w: Math.min(r1.x + r1.w, r2.x + r2.w) - x, h: Math.min(r1.y + r1.h, r2.y + r2.h) - y };
}
