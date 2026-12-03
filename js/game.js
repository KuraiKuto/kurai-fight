// Match flow, fixed-timestep loop, hit detection and fighter separation.
//
// A match is the first to `roundsToWin` rounds (best of three). Each round goes
// intro (ROUND 1) → fight → ko (banner + slow motion), then either the next
// round or over (results screen). Plus title, where the fighters idle behind
// the title screen (main.js shows it). `paused` freezes any of the round phases.
// `mode` is 1 (the computer plays P2, see cpu.js) or 2 (two players, one keyboard).
(() => {
// Stand-ins so the rules run with no sound and no effects: in the tests, and
// when the computer imagines a move (Game.sandbox).
const SILENT = { play() {}, setLoop() {}, music() {}, setPaused() {} };
// The rules below run thousands of times a second when the computer thinks
// ahead, so the globals they lean on get local names.
const { CONFIG } = KF;
const { min, max, abs, sign, round, floor, random } = Math;
const NO_FX = { spark() {}, launch() {}, fizzle() {}, koLanding() {}, projectileFx() {} };
// What a projectile sounds like as it leaves, by its `kind`, and what a
// special sounds like when it lands, by its `spark`.
const LAUNCH_SOUND = { rocket: 'rocket', heart: 'heart' };
const IMPACT_SOUND = { lightning: 'dashHit', explosion: 'explosion', heart: 'heartHit' };

KF.Game = class Game {
  // `audio` is a KF.Audio (js/audio.js); without one the game is silent.
  constructor(canvas, koScreen, { audio = SILENT } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.koScreen = koScreen;
    this.audio = audio;
    this.keyboard = new KF.Keyboard();
    this.touch = null;             // on-screen buttons (js/touch.js); main.js sets it
    this.renderer = new KF.Renderer(this.ctx);
    this.hud = new KF.Hud();
    this.effects = new KF.Effects();
    this.display = null;           // fits the canvas to the screen's pixels (js/display.js); main.js sets it
    this.setFighters(KF.PLAYERS.map((p) => p.fighter));
    this.projectiles = [];
    this.roundsToWin = 1;          // a lone round, until newMatch() starts a real match
    this.rounds = [0, 0];          // rounds won in this match
    this.round = 1;
    this.wins = [0, 0];            // matches won since leaving the title screen
    this.mode = 2;
    this.cpu = null;               // created on the first 1 PLAYER match, then kept so it remembers how you did
    this.cpuPairing = null;        // the two fighters it last played, "p1,p2": its habits are for that pair only
    this.paused = false;
    this.onChange = null;          // called when the phase or pause changes (main.js shows and hides things)
    this.debug = false;

    this.accumulator = 0;
    this.lastTime = 0;
    this.frame = this.frame.bind(this);
    this.startRound();
  }

  start() {
    requestAnimationFrame(this.frame);
  }

  // Who is fighting: two names from KF.FIGHTERS, P1's then P2's. The same
  // fighter twice is fine; the second one is drawn in other colors.
  setFighters(picks) {
    this.picks = [...picks];
    this.fighters = this.picks.map((name) => new KF.Fighter(KF.FIGHTERS[name]));
    this.fighters[1].alt = this.picks[0] === this.picks[1];
  }

  // The select screen: stand these two on the stage behind it.
  preview(picks) {
    if (this.phase !== 'title' || picks.join() === this.picks.join()) return;
    this.setFighters(picks);
    this.resetRound();
  }

  // Both fighters back to their marks, full health, a full clock.
  resetRound() {
    const { width, roundSeconds, tickRate } = CONFIG;
    this.fighters[0].reset(width * 0.3, 1);
    this.fighters[1].reset(width * 0.7, -1);
    this.lastState = this.fighters.map((f) => f.state); // for fighterSounds()
    this.lastStep = [null, null];                       // likewise: which footfall each walk is on
    this.projectiles = [];
    this.effects.reset();
    this.timeFrames = roundSeconds * tickRate;
    this.hitstop = 0;
    this.shake = 0;
    this.result = null;
    this.hud.reset(this.fighters);
    if (this.cpu) this.cpu.newRound();
    this.koScreen.hide();
    this.paused = false;
    this.audio.setPaused(false);
    this.audio.setLoop('rocket', false);
  }

  startRound() {
    this.resetRound();
    this.setPhase('intro');
    this.audio.music(this.deciding ? 'final' : 'fight');
    this.audio.play('round');
  }

  // Round one of a new match; the match count (`wins`) carries over.
  startMatch() {
    this.rounds = [0, 0];
    this.round = 1;
    this.startRound();
  }

  rematch() {
    if (this.phase === 'over') this.startMatch();
  }

  // Start the match over from round one (the pause menu's Restart).
  restart() {
    if (this.phase !== 'title') this.startMatch();
  }

  // From the title screen: a fresh match, scores at zero. `picks` names the
  // two fighters (see setFighters); left out, they stay as they were.
  newMatch(mode, roundsToWin = CONFIG.roundsToWin, picks = this.picks) {
    this.mode = mode;
    this.roundsToWin = roundsToWin;
    if (picks.join() !== this.picks.join()) this.setFighters(picks);
    if (mode === 1) {
      this.cpu ||= new KF.Cpu();
      // Other fighters, other habits: what it learned no longer applies. Judged
      // against the pair it last played, not the pair on stage, which the
      // select screen has already changed by now (preview).
      const pairing = this.picks.join();
      if (this.cpuPairing !== pairing) this.cpu.forget();
      this.cpuPairing = pairing;
    }
    this.wins = [0, 0];
    this.startMatch();
  }

  // Back to the title screen: the fighters idle on the empty stage.
  showTitle() {
    this.resetRound();
    this.setPhase('title');
    this.audio.music('title');
  }

  // True when whoever takes this round takes the match (and it isn't the first round).
  get deciding() {
    return this.round > 1 && this.rounds.every((r) => r === this.roundsToWin - 1);
  }

  get matchOver() {
    return this.rounds.some((r) => r >= this.roundsToWin);
  }

  // 0 or 1, or null while the match is still on or if it ended level.
  get matchWinner() {
    const [a, b] = this.rounds;
    return !this.matchOver || a === b ? null : a > b ? 0 : 1;
  }

  // Freeze the round (Esc, the pause button, or the window losing focus).
  // Returns false where there is nothing to pause: the title and results screens.
  pause() {
    if (this.paused || !['intro', 'fight', 'ko'].includes(this.phase)) return false;
    this.paused = true;
    this.audio.setPaused(true);
    this.audio.play('pause');
    this.onChange?.();
    return true;
  }

  resume() {
    if (!this.paused) return;
    this.paused = false;
    // Whatever was pressed while paused was meant for the menu, not the fight.
    this.keyboard.endTick();
    this.touch?.endTick();
    this.audio.setPaused(false);
    this.audio.play('resume');
    this.onChange?.();
  }

  setPhase(phase) {
    this.phase = phase;
    this.phaseFrame = 0;
    this.onChange?.();
  }

  frame(now) {
    const { step, koSlowMoFrames } = CONFIG;
    // Clamp long gaps (tab switch, breakpoint) so we don't fast-forward the fight.
    let elapsed = this.lastTime ? min((now - this.lastTime) / 1000, 0.1) : 0;
    this.lastTime = now;
    if (this.paused) elapsed = 0; // still drawn, but no time passes
    if (this.phase === 'ko' && this.result.reason === 'KO' && this.phaseFrame < koSlowMoFrames) {
      elapsed *= 0.35;
    }

    this.display?.frame(now);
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
    this.touch?.endTick();

    this.advance(inputs, fighting);
    // The round's winner strikes a pose once they're back on their feet.
    if (this.result && this.result.winner !== null) this.fighters[this.result.winner].celebrate();
    for (const f of this.fighters) this.effects.fighterFx(f);
    this.fighterSounds();
    this.updatePhase();
  }

  // One tick of the rules: both fighters act, projectiles fly, hits land,
  // nobody overlaps. Everything a move's outcome depends on is in here.
  advance(inputs, fighting = true) {
    const [a, b] = this.fighters;
    a.update(inputs[0], b);
    b.update(inputs[1], a);
    for (const f of this.fighters) this.handleEvents(f);
    this.updateProjectiles();
    if (fighting) this.resolveHits();
    this.removeProjectiles();
    this.separate();
  }

  // The same rules on stand-in fighters, with no drawing, sound, clock or
  // score: the computer uses it to try a move out in its head (cpu.js). Call
  // advance() on it; hitstop is skipped, since it freezes both sides alike.
  // `projectiles`: any already in flight, each owned by one of `fighters`.
  static sandbox(fighters, projectiles = []) {
    return Object.assign(Object.create(Game.prototype), {
      fighters, projectiles, effects: NO_FX, audio: SILENT, hitstop: 0, shake: 0,
    });
  }

  handleEvents(f) {
    for (const e of f.events) {
      if (e.type === 'fire') {
        const p = new KF.Projectile(f, e.move);
        this.projectiles.push(p);
        this.effects.launch(p);
        this.sound(LAUNCH_SOUND[p.kind] || 'rocket', p.x);
      } else if (e.type === 'land' && f.state === 'ko') {
        this.effects.koLanding(f);
        this.shake = max(this.shake, 4);
        this.sound('koLand', f.x);
      } else if (e.type === 'land') {
        this.sound('land', f.x, { who: f.def.voice });
      }
    }
    f.events.length = 0;
  }

  // Play a sound from a place on the stage (panned a little toward that side).
  sound(name, x, opts) {
    this.audio.play(name, { pan: (x / CONFIG.width - 0.5) * 1.2, ...opts });
  }

  // Sounds that follow from what a fighter is doing, read off its state the
  // way the views and effects do, so the fighter itself knows nothing of sound.
  // Runs once per tick the fighters move, so each stateFrame is seen once.
  fighterSounds() {
    this.fighters.forEach((f, i) => {
      const was = this.lastState[i];
      this.lastState[i] = f.state;
      const who = f.def.voice;
      // A foot comes down every 16 ticks of the walk cycle (sprite-view.js),
      // which runs at three quarters speed going backward.
      const step = f.state !== 'walk' ? null : floor(f.gait < 0 ? (-f.gait - 0.75) / 16 : (f.gait - 1) / 16);
      if (step !== null && step !== this.lastStep[i]) this.sound('step', f.x, { who });
      this.lastStep[i] = step;
      if (f.state === 'jump' && (was === 'idle' || was === 'walk')) this.sound('jump', f.x, { who });
      if (f.move && f.stateFrame === 1) {
        if (f.state === 'special') this.sound('charge', f.x, { who });
        else this.sound('swing', f.x, { who, heavy: f.state === 'kick' });
      }
      if (f.move?.dashSpeed && f.stateFrame === f.move.startup + 1) this.sound('dash', f.x, { who });
    });
    const rocket = this.projectiles.find((p) => p.kind === 'rocket');
    this.audio.setLoop('rocket', !!rocket, rocket && { pan: (rocket.x / CONFIG.width - 0.5) * 1.2 });
  }

  // P1 is the keyboard and, on a phone, the on-screen buttons. In 1 PLAYER
  // mode they may use either set of keys, and the computer plays P2.
  readInputs() {
    const touch = this.touch ? [this.touch.read()] : [];
    if (this.mode !== 1) {
      const [p1, p2] = KF.PLAYERS.map((p) => this.keyboard.read(p.controls));
      return [KF.Keyboard.merge(p1, ...touch), p2];
    }
    const downKeys = KF.PLAYERS.map((p) => p.controls.down);
    const [p1, p2] = KF.PLAYERS.map((p) => this.keyboard.read(p.controls, downKeys));
    const [a, b] = this.fighters;
    return [KF.Keyboard.merge(p1, p2, ...touch), this.cpu.read(b, a, this)];
  }

  updateProjectiles() {
    for (const p of this.projectiles) {
      p.update();
      this.effects.projectileFx(p);
    }
  }

  // Drop projectiles that hit something, flew their full range or left the screen.
  removeProjectiles() {
    const { width } = CONFIG;
    for (const p of this.projectiles) {
      if (!p.alive) continue;
      if (p.spent) {
        this.effects.fizzle(p);
        this.sound('fizzle', p.x, { kind: p.kind });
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
    return hits.length;
  }

  // The attacker's hitbox if it touches the defender this tick, else null.
  connects(attacker, defender) {
    const hit = attacker.hitbox;
    return hit && defender.state !== 'ko' && overlaps(hit, defender.hurtbox) ? hit : null;
  }

  // Melee and projectile hits both land here. `hitbox` is what touched the
  // defender, `dir` the direction the hit pushes (+1 = right).
  applyHit(attacker, defender, move, hitbox, dir) {
    const { hitstopFrames, blockstopFrames } = CONFIG;
    const contact = intersection(hitbox, defender.hurtbox);
    const x = contact.x + contact.w / 2;
    const y = contact.y + contact.h / 2;

    if (defender.canBlock(dir)) {
      defender.blockHit(move, dir);
      this.effects.spark('block', x, y, dir);
      this.sound('block', x, { who: defender.def.voice });
      this.hitstop = max(this.hitstop, blockstopFrames);
      this.shake = max(this.shake, 2);
    } else {
      defender.takeHit(move, dir);
      this.effects.spark(move.spark || 'hit', x, y, dir, move.damage >= 10 ? 1.3 : 1);
      // The specials have their own impact; everything else is a plain hit.
      const impact = IMPACT_SOUND[move.spark] || 'hit';
      this.sound(impact, x, { who: defender.def.voice, heavy: move.damage >= 10 });
      this.hitstop = hitstopFrames;
      this.shake = move.damage >= 10 ? 8 : 5;
    }
  }

  // Fighters can't walk through each other, or off the stage.
  separate() {
    const [a, b] = this.fighters;
    const { width, stageMargin, wallPadding, koWallSlide } = CONFIG;
    const minDist = (a.def.width + b.def.width) / 2;
    // A knocked-out body doesn't push: the winner can stand over it.
    const bothUp = a.state !== 'ko' && b.state !== 'ko';
    const stacked = bothUp && a.y - a.def.height < b.y && b.y - b.def.height < a.y;
    const side = b.x !== a.x ? sign(b.x - a.x) : a.facing; // which side of a is b on
    // The pushbox stays on stage, and so does the art behind a cornered fighter.
    const minX = (f) => max(stageMargin + f.def.width / 2, wallPadding + (f.def.backReach || 0));
    const maxX = (f) => width - minX(f);

    if (stacked) {
      const overlap = minDist - abs(b.x - a.x);
      if (overlap > 0) {
        a.x -= (side * overlap) / 2;
        b.x += (side * overlap) / 2;
      }
    }

    for (const f of this.fighters) f.x = min(maxX(f), max(minX(f), f.x));

    // If one fighter is pinned against a wall, push the other one out instead.
    if (stacked && abs(b.x - a.x) < minDist) {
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
      const target = min(width - edge, max(edge, f.x));
      const gap = target - f.x;
      if (gap === 0) continue;
      if (sign(f.vx) === -sign(gap)) f.vx = 0;
      f.x += max(-koWallSlide, min(koWallSlide, gap));
    }
  }

  updatePhase() {
    const { introFrames, koDelayFrames, tickRate } = CONFIG;
    if (this.phase === 'intro') {
      if (this.phaseFrame >= introFrames) {
        this.setPhase('fight');
        this.audio.play('fight');
      }
    } else if (this.phase === 'fight') {
      if (this.fighters.some((f) => f.health <= 0)) {
        this.endRound('KO');
      } else if (--this.timeFrames <= 0) {
        this.timeFrames = 0;
        this.endRound('TIME');
      } else if (this.timeFrames <= 10 * tickRate && this.timeFrames % tickRate === 0) {
        this.audio.play('tick'); // the last ten seconds
      }
    } else if (this.phase === 'ko' && this.phaseFrame >= koDelayFrames) {
      if (this.matchOver) this.endMatch();
      else {
        this.round++;
        this.startRound();
      }
    }
  }

  // The round goes to whoever has more health left. A drawn round counts for
  // both, so a match never needs more than 2 × roundsToWin − 1 rounds.
  endRound(reason) {
    const [a, b] = this.fighters;
    const winner = a.health === b.health ? null : a.health > b.health ? 0 : 1;
    this.rounds = this.rounds.map((r, i) => r + (winner === null || winner === i ? 1 : 0));
    this.result = { reason, winner, double: reason === 'KO' && winner === null };
    if (this.matchWinner !== null) this.wins[this.matchWinner]++;
    // Attacks already under way finish, but nothing new starts after the bell.
    for (const f of this.fighters) f.clearBuffer();
    if (this.mode === 1) this.cpu.roundOver(this.result);
    this.setPhase('ko');
    this.audio.play(reason === 'KO' ? 'ko' : 'timeUp');
  }

  // Results screen. It names the match winner, who is the last round's winner
  // unless that round was drawn.
  endMatch() {
    const winner = this.matchWinner;
    this.setPhase('over');
    this.audio.music(null);
    this.audio.play(winner === null ? 'draw' : this.mode === 1 && winner === 1 ? 'lose' : 'win');
    this.koScreen.show({ ...this.result, winner }, this.fighters, this.rounds, this.mode, this.wins);
  }

  // One canvas pixel per screen pixel, so nothing is drawn small and
  // stretched: KF.Display sizes the stage to whole device pixels and says how
  // many. (Fewer only if this device can't keep up at full size; see
  // display.js.) Drawing code always uses logical coordinates.
  resize() {
    const dpr = window.devicePixelRatio || 1;
    const size = this.display?.fit() || {
      width: max(1, round(this.canvas.clientWidth * dpr)),
      height: max(1, round(this.canvas.clientHeight * dpr)),
    };
    if (this.canvas.width !== size.width || this.canvas.height !== size.height) {
      this.canvas.width = size.width;
      this.canvas.height = size.height;
    }
    this.scale = size.width / CONFIG.width;
  }

  render() {
    const { ctx, scale } = this;
    // Whole screen pixels for anything that slides, so art isn't smeared
    // across two of them.
    const snap = (v) => round(v * scale) / scale;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    this.renderer.scale = scale;

    ctx.save();
    if (this.shake > 0) {
      ctx.translate(snap((random() - 0.5) * this.shake * 1.5), snap((random() - 0.5) * this.shake * 1.5));
    }
    this.renderer.drawBackdrop();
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
    const banner = this.paused ? null : this.bannerText(); // the pause menu has the middle of the screen
    if (banner) this.hud.drawBanner(ctx, banner, this.phaseFrame);
  }

  bannerText() {
    if (this.phase === 'intro') {
      if (this.roundsToWin === 1) return 'READY?';
      return this.deciding ? 'FINAL ROUND' : `ROUND ${this.round}`;
    }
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
  const x = max(r1.x, r2.x);
  const y = max(r1.y, r2.y);
  return { x, y, w: min(r1.x + r1.w, r2.x + r2.w) - x, h: min(r1.y + r1.h, r2.y + r2.h) - y };
}
})();
