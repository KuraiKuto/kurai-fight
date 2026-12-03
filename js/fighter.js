// Fighter simulation: physics, state machine and attacks.
// This class never draws anything. Views read its public fields, listed in
// the README under "How it fits together".
//
// States: idle, walk, jump, punch, kick, special, hurt, block, ko, win
KF.Fighter = class Fighter {
  constructor(def) {
    this.def = def;
    // Frame data is shared; the hitbox can come from this fighter's own art.
    // The special slot holds this fighter's own move (def.special).
    this.moves = {};
    const slots = { punch: 'punch', kick: 'kick', special: def.special };
    for (const [slot, name] of Object.entries(slots)) {
      const move = KF.MOVES[name];
      if (move) this.moves[slot] = { ...move, name, hitbox: def.hitboxes?.[slot] || move.hitbox };
    }
    this.reset(0, 1);
  }

  reset(x, facing) {
    this.x = x;                    // center of the feet
    this.y = KF.CONFIG.groundY;    // bottom of the feet
    this.vx = 0;
    this.vy = 0;
    this.facing = facing;          // 1 = right, -1 = left
    this.health = this.def.maxHealth;
    this.move = null;              // entry from this.moves while attacking
    this.moveHasHit = false;       // each attack connects at most once (hit or blocked)
    this.hitstun = 0;
    this.blockstun = 0;
    this.holdDir = 0;              // -1 / 0 / 1: left/right input held this tick
    this.projectileOut = false;    // set by the game while this fighter's projectile flies
    this.events = [];              // things the game reacts to ('land', 'fire'); drained every tick
    this.hitFlash = 0;             // ticks left of the white "got hit" flash
    this.landFrames = 0;           // ticks left of settling after a jump lands
    this.gait = 0;                 // where the walk cycle is, in ticks: forward counts up, backward down
    this.buffered = null;          // last pressed action, kept for a few ticks
    this.bufferFrames = 0;
    this.setState('idle');
  }

  setState(state) {
    this.state = state;
    this.stateFrame = 0;           // ticks spent in the current state
  }

  get grounded() {
    return this.y >= KF.CONFIG.groundY && this.vy >= 0;
  }

  // Per-state box from the roster if there is one, else the pushbox.
  get hurtbox() {
    const { width, height, hurtboxes } = this.def;
    return this.toWorld(hurtboxes?.[this.state] || { x: -width / 2, y: -height, w: width, h: height });
  }

  // Feet-relative, right-facing box → world-space rectangle.
  toWorld(box) {
    const x = this.facing === 1 ? this.x + box.x : this.x - box.x - box.w;
    return { x, y: this.y + box.y, w: box.w, h: box.h };
  }

  // 'startup' | 'active' | 'recovery', or null when not attacking.
  get attackPhase() {
    const m = this.move;
    if (!m) return null;
    if (this.stateFrame <= m.startup) return 'startup';
    if (this.stateFrame <= m.startup + m.active) return 'active';
    return 'recovery';
  }

  // World-space rectangle that can hit the opponent this tick, or null.
  // Projectile moves have no hitbox of their own: the projectile does the hitting.
  get hitbox() {
    if (this.moveHasHit || this.attackPhase !== 'active' || !this.move.hitbox) return null;
    return this.toWorld(this.move.hitbox);
  }

  update(input, opponent) {
    this.holdDir = (input.right ? 1 : 0) - (input.left ? 1 : 0);
    this.bufferInput(input);
    if (this.hitFlash > 0) this.hitFlash--;
    if (this.landFrames > 0) this.landFrames--;

    switch (this.state) {
      case 'idle':
      case 'walk': this.updateGrounded(opponent); break;
      case 'jump': this.updateAirborne(); break;
      case 'punch':
      case 'kick':
      case 'special': this.updateAttack(); break;
      case 'hurt': this.updateHurt(); break;
      case 'block': this.updateBlock(); break;
      case 'ko': this.updateKO(); break;
      case 'win': this.vx = 0; break;
    }

    this.applyPhysics();
    this.stateFrame++;
  }

  bufferInput(input) {
    if (this.bufferFrames > 0 && --this.bufferFrames === 0) this.buffered = null;
    // Later entries win if several are pressed on the same tick.
    for (const action of ['up', 'kick', 'punch']) {
      if (input.pressed[action]) {
        // Down + punch is the special move. What counts is whether down was
        // held together with the press (the keyboard and the touch pad say so
        // in downAtPress), not whether it happens to be down on this tick.
        // An input that doesn't say (the computer's) is taken as it stands.
        const down = input.downAtPress ? !!input.downAtPress[action] : input.down;
        this.buffered = action === 'punch' && down ? 'special' : action;
        this.bufferFrames = KF.CONFIG.inputBufferFrames;
      }
    }
  }

  clearBuffer() {
    this.buffered = null;
    this.bufferFrames = 0;
  }

  consume(action) {
    if (this.buffered !== action) return false;
    this.clearBuffer();
    return true;
  }

  updateGrounded(opponent) {
    this.faceToward(opponent);
    const dir = this.holdDir;

    // Only one projectile at a time: while it flies, down + punch is a plain punch.
    if (this.consume('special')) return this.startAttack(this.canSpecial ? 'special' : 'punch');
    if (this.consume('punch')) return this.startAttack('punch');
    if (this.consume('kick')) return this.startAttack('kick');
    if (this.consume('up')) return this.jump(dir);

    const backward = dir !== 0 && dir !== this.facing;
    const pace = backward ? KF.CONFIG.backwalkRatio : 1;
    this.vx = dir * this.def.walkSpeed * pace;
    const next = dir === 0 ? 'idle' : 'walk';
    if (this.state !== next) {
      this.setState(next);
      this.gait = 0;               // every walk starts on the same foot
    }
    // The steps keep time with the ground covered: slower going backward.
    if (dir !== 0) this.gait += backward ? -pace : pace;
  }

  // The round is won: stand tall. Only from a neutral stance, so an attack or
  // a fall finishes first. Purely for show; the round is already over.
  celebrate() {
    if (!this.grounded || (this.state !== 'idle' && this.state !== 'walk')) return false;
    this.vx = 0;
    this.setState('win');
    return true;
  }

  get canSpecial() {
    const special = this.moves.special;
    return !!special && !(special.projectile && this.projectileOut);
  }

  // Specials are ground-only; down + punch in the air is an air punch.
  updateAirborne() {
    if (this.consume('punch') || this.consume('special')) return this.startAttack('punch');
    if (this.consume('kick')) return this.startAttack('kick');
  }

  updateAttack() {
    const m = this.move;
    // stateFrame is incremented after this, so this range lines up with the
    // ticks on which the hitbox is active.
    const dashing = m.dashSpeed && this.stateFrame >= m.startup && this.stateFrame < m.startup + m.active;
    if (dashing && !this.moveHasHit) this.vx = this.facing * m.dashSpeed;
    else if (this.grounded) this.vx = m.dashSpeed ? this.vx * 0.6 : 0; // a dash slides to a stop

    if (m.projectile && this.stateFrame === m.startup) this.events.push({ type: 'fire', move: m });

    if (this.stateFrame >= m.startup + m.active + m.recovery) {
      this.move = null;
      this.setState(this.grounded ? 'idle' : 'jump');
    }
  }

  updateHurt() {
    if (this.grounded) this.vx *= KF.CONFIG.groundFriction;
    this.hitstun--;
    if (this.hitstun <= 0 && this.grounded) this.setState('idle');
  }

  updateBlock() {
    this.vx *= KF.CONFIG.groundFriction;
    if (--this.blockstun <= 0) this.setState('idle');
  }

  updateKO() {
    if (this.grounded) this.vx *= KF.CONFIG.groundFriction;
  }

  faceToward(opponent) {
    if (Math.abs(opponent.x - this.x) > 1) this.facing = opponent.x > this.x ? 1 : -1;
  }

  jump(dir) {
    this.vy = -this.def.jumpSpeed;
    this.vx = dir * this.def.jumpForwardSpeed;
    this.setState('jump');
  }

  startAttack(name) {
    this.move = this.moves[name];
    this.moveHasHit = false;
    if (this.grounded) this.vx = 0;
    this.setState(name);
  }

  // Holding away from a hit blocks it, on the ground and when not busy.
  // `dir` is the direction the hit pushes (+1 = right). Once blocking, the
  // fighter keeps blocking until blockstun ends.
  canBlock(dir) {
    if (!this.grounded) return false;
    if (this.state === 'block') return true;
    return (this.state === 'idle' || this.state === 'walk') && this.holdDir === dir;
  }

  takeHit(move, dir) {
    this.health = Math.max(0, this.health - move.damage);
    this.move = null;
    this.hitFlash = 10;
    this.vx = dir * move.knockback;

    if (this.health === 0) {
      this.knockOut();
    } else {
      this.hitstun = move.hitstun;
      if (!this.grounded) this.vy = Math.min(this.vy, -250);
      this.setState('hurt');
    }
  }

  // A blocked hit only chips a little health and pushes the defender back.
  blockHit(move, dir) {
    this.health = Math.max(0, this.health - move.chip);
    this.vx = dir * move.knockback * KF.CONFIG.blockPushRatio;
    if (this.health === 0) return this.knockOut();
    this.blockstun = move.blockstun;
    this.setState('block');
  }

  knockOut() {
    this.move = null;
    this.vy = -KF.CONFIG.koLaunch;
    this.vx *= 1.2;
    this.setState('ko');
  }

  applyPhysics() {
    const { step, gravity, groundY } = KF.CONFIG;
    const airborne = this.y < groundY || this.vy < 0;
    if (airborne) this.vy += gravity * step;
    this.x += this.vx * step;
    this.y += this.vy * step;
    if (airborne && this.y >= groundY) {
      this.y = groundY;
      this.vy = 0;
      this.land();
    }
  }

  land() {
    this.events.push({ type: 'land' });
    if (this.state === 'jump') {
      // An ordinary jump: a moment of settling, which the views draw.
      this.landFrames = KF.CONFIG.landSquashFrames;
      this.setState('idle');
    } else if (this.move) this.vx = 0;
    else if (this.state === 'hurt' || this.state === 'ko') this.vx *= 0.5;
  }
};
