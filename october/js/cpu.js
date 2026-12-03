// The computer opponent for 1 PLAYER mode. read() returns the same input
// object as KF.Keyboard.read(), so the fighter can't tell it from a person.
//
// It plays like a patient beginner: it only looks at the fight every so many
// ticks (its reaction time), walks in, throws a punch or kick when in range,
// sometimes blocks or hits back after a miss, and fires its rocket from afar.
// How often it does each comes from KF.CPU in config.js, blended by its level.
KF.Cpu = class Cpu {
  constructor(random = Math.random) {
    this.random = random;
    this.level = KF.CPU.startLevel;
    this.newRound();
  }

  newRound() {
    this.wait = 20;                 // first look a moment after FIGHT!
    this.plan = Cpu.idlePlan();
  }

  // What it's doing until its next decision. `move`: +1 toward the opponent,
  // -1 away (which also blocks), 0 still. `presses`: buttons to tap, each
  // `at` that many ticks from now; `down` is held for a down + punch special.
  static idlePlan() {
    return { move: 0, moveTicks: 0, stopAt: 0, down: false, presses: [] };
  }

  roundOver(result) {
    const { afterWin, afterLoss, minLevel, maxLevel } = KF.CPU;
    if (result.winner === 1) this.level += afterWin;
    else if (result.winner === 0) this.level += afterLoss;
    this.level = Math.min(maxLevel, Math.max(minLevel, this.level));
  }

  // Its level right now: lower while it leads on health.
  currentLevel(me, foe) {
    const lead = me.health / me.def.maxHealth - foe.health / foe.def.maxHealth;
    return Math.min(1, Math.max(0, this.level - KF.CPU.leadEase * Math.max(0, lead)));
  }

  read(me, foe, game) {
    if (--this.wait <= 0) this.decide(me, foe, game);

    const p = this.plan;
    const toward = foe.x >= me.x ? 1 : -1;
    const dist = Math.abs(foe.x - me.x);
    if (p.move === 1 && dist <= p.stopAt) {
      // Arrived: stop, and look again a little sooner than usual.
      p.moveTicks = 0;
      this.wait = Math.min(this.wait, 6);
    }
    const dir = p.moveTicks > 0 ? p.move * toward : 0;
    if (p.moveTicks > 0) p.moveTicks--;

    const input = { left: dir < 0, right: dir > 0, up: false, down: p.down, punch: false, kick: false, pressed: {} };
    for (const press of p.presses) {
      if (press.at-- === 0) {
        input[press.action] = true;
        input.pressed[press.action] = true;
      }
    }
    p.presses = p.presses.filter((press) => press.at >= 0);
    if (!p.presses.length) p.down = false;
    return input;
  }

  decide(me, foe, game) {
    const c = KF.CPU;
    const level = this.currentLevel(me, foe);
    const chance = ([easy, hard]) => this.random() < easy + (hard - easy) * level;
    const [fastest, slowest] = [c.thinkTicks[1], c.thinkTicks[0]];
    const dist = Math.abs(foe.x - me.x);
    // Up close there's more to react to, so it looks more often.
    const think = (slowest + (fastest - slowest) * level) * (dist < 160 ? 0.5 : 1);
    this.wait = Math.max(3, Math.round(think * (0.7 + 0.6 * this.random())));

    const plan = (this.plan = Cpu.idlePlan());
    const attacking = foe.move && foe.attackPhase !== 'recovery';
    const reach = foe.move?.dashSpeed ? 280 : 170;
    const incoming = game.projectiles.some((p) => p.owner === foe && Math.abs(p.x - me.x) < 220);
    const busy = me.state !== 'idle' && me.state !== 'walk';

    // Something is coming: hold back to block.
    if (((attacking && dist < reach) || incoming) && chance(c.blockChance)) {
      plan.move = -1;
      plan.moveTicks = 24;
      return;
    }
    if (busy) return;

    // The opponent missed up close and is stuck recovering: hit back.
    if (foe.attackPhase === 'recovery' && dist < 125 && chance(c.punishChance)) {
      plan.presses.push({ action: dist < 100 ? 'punch' : 'kick', at: 0 });
      return;
    }

    if (dist < 125) {
      if (chance(c.attackChance)) {
        plan.presses.push({ action: dist < 100 && this.random() < 0.6 ? 'punch' : 'kick', at: 0 });
      } else if (this.random() < 0.3) {
        plan.move = -1; // step back
        plan.moveTicks = 14;
      }
      return;
    }

    if (dist > 320 && me.canSpecial && chance(c.rocketChance)) {
      plan.down = true;
      plan.presses.push({ action: 'punch', at: 0 });
      return;
    }

    if (dist < 280 && chance(c.jumpChance)) {
      plan.move = 1;
      plan.moveTicks = 30;
      plan.presses.push({ action: 'up', at: 0 }, { action: 'kick', at: 16 });
      return;
    }

    // Walk in to a little inside punch range, or now and then just wait.
    if (this.random() < 0.85) {
      plan.move = 1;
      plan.moveTicks = 90;
      plan.stopAt = 90 + this.random() * 30;
    }
  }
};
