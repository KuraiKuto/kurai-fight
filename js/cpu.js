// The computer opponent for 1 PLAYER mode. read() returns the same input
// object as KF.Keyboard.read(), so the fighter can't tell it from a person.
//
// It plays like a patient beginner: it only looks at the fight every so many
// ticks, walks in, throws a punch or kick when in range, sometimes blocks or
// hits back after a miss, and uses its fighter's special where that special
// works: a projectile from afar, a dash from mid range. It can play any
// fighter in the roster against any other, and reads its ranges off their
// own moves. How often it does each thing comes from KF.CPU in config.js,
// blended by its level.
//
// It also notices what you keep doing. It remembers your last few attacks,
// and when they make a pattern (the same move again and again, or the same
// two or three in turn) it expects the next one: it pictures you doing it and
// picks the reply that comes out best, the way a person stops falling for
// the same thing (see expecting() and answer()).
//
// It never cheats, and qa/repeat.test.cjs holds it to that:
//   - It acts only through that input object: same moves, same damage, same
//     frame data as the player's fighter. Nothing is given to it for free.
//   - It sees the fight a reaction time late (KF.CPU.reactionTicks). What it
//     knows about you is what was on screen that long ago, carried forward
//     by guessing you kept doing the same thing. It can be ready for a move,
//     but it can't react to one faster than a person could.
//   - It reads bodies, not buttons: never the keyboard, never your input buffer.
(() => {
// A fighter's state at one moment, to remember it by.
const copy = (f) => Object.assign(Object.create(Object.getPrototypeOf(f)), f, { events: [] });
// The same for a projectile in flight, belonging to `owner`.
const copyShot = (p, owner) => Object.assign(Object.create(KF.Projectile.prototype), p, { owner });
// How far in front of its feet a fighter's move reaches.
const reachOf = (move) => (move?.hitbox ? move.hitbox.x + move.hitbox.w : 0);
// ...and how far a projectile special carries, from the thrower's feet.
const carryOf = (move) => (move?.projectile ? move.projectile.x + move.projectile.range : 0);
const perTick = (shot) => shot.move.projectile.speed * KF.CONFIG.step;

// Stand-in fighters for sandbox runs, made once and overwritten each run:
// thousands of runs a second would otherwise mean thousands of new objects.
const standIns = new Map();
function standIn(slot, state) {
  let fighter = standIns.get(slot);
  if (fighter?.def !== state.def) standIns.set(slot, (fighter = new KF.Fighter(state.def)));
  const { events } = fighter;
  events.length = 0;
  return Object.assign(fighter, state, { events });
}

const NEUTRAL = () => ({ left: false, right: false, up: false, down: false, punch: false, kick: false, pressed: {} });

KF.Cpu = class Cpu {
  // `side`: which fighter it plays, 1 (P2) in the game. The tests also sit
  // one in P1's seat, to play the fighters against each other.
  constructor(random = Math.random, side = 1) {
    this.random = random;
    this.side = side;
    this.level = KF.CPU.startLevel;
    this.history = [];              // your last few attacks, oldest first, by name (see notice())
    this.how = {};                  // move name → how you do it: which button, from a jump, walking in
    this.newRound();
  }

  // You changed fighter (or it did): the habits it had learned were another
  // fighter's. What it knows of how good you are (its level) it keeps.
  forget() {
    this.history = [];
    this.how = {};
  }

  // Its level and what it has learned about you carry over between rounds.
  newRound() {
    this.wait = 20;                 // first look a moment after FIGHT!
    this.plan = Cpu.idlePlan();
    this.sight = [];                // the last reactionTicks ticks, which it hasn't taken in yet
    this.seen = null;               // the newest tick it has taken in
    this.ready = false;             // on guard for what it expects (rolled each time you attack)
    this.quiet = 0;                 // ticks since it last watched you attack
    this.free = 0;                  // ticks it has watched you stand free since your last move
    this.believedShots = [];        // your projectiles in flight, as far as it knows
    this.along = 0;                 // see believe()
    this.shots = [];                // those and its own
  }

  // What it's doing until its next decision. `moves`: legs to walk, in order;
  // `dir` +1 is toward the opponent, -1 away (which also blocks); a leg toward
  // ends early within `stopAt` px. `presses`: buttons to tap, each `at` that
  // many ticks from now; `down` is held for a down + punch special.
  // `counter`: a strike held back until the opponent's attack has been
  // blocked or has missed, { strike, stepIn (ticks to walk in first) }.
  static idlePlan() {
    return { moves: [], down: false, presses: [], counter: null };
  }

  // This tick's input from a plan, which it uses up as it goes.
  static act(plan, toward, dist, me, foe) {
    const input = NEUTRAL();
    if (plan.counter) {
      if (Cpu.opening(me, foe)) {
        const { strike, stepIn } = plan.counter;
        plan.moves = stepIn ? [{ dir: 1, ticks: stepIn }] : [];
        plan.presses = [{ action: strike, at: stepIn }];
        plan.counter = null;
      } else {
        plan.moves = [{ dir: -1, ticks: 1 }]; // guard up until then
      }
    }
    const leg = plan.moves[0];
    if (leg) {
      if (leg.dir === 1 && dist <= (leg.stopAt || 0)) {
        leg.ticks = 0;
        plan.arrived = true;
      }
      if (leg.ticks-- > 0) {
        input.left = leg.dir * toward < 0;
        input.right = leg.dir * toward > 0;
      }
      if (leg.ticks <= 0) plan.moves.shift();
    }
    input.down = plan.down;
    for (const press of plan.presses) {
      if (press.at-- === 0) {
        input[press.action] = true;
        input.pressed[press.action] = true;
      }
    }
    plan.presses = plan.presses.filter((press) => press.at >= 0);
    if (!plan.presses.length) plan.down = false;
    return input;
  }

  // The moment to hit back: its guard is about to come down after a block,
  // or the opponent's attack is past its active ticks and didn't touch it.
  static opening(me, foe) {
    if (me.state === 'block') return me.blockstun <= 1;
    return me.state !== 'hurt' && !!foe.move && foe.attackPhase === 'recovery';
  }

  roundOver(result) {
    const { afterWin, afterLoss, minLevel, maxLevel } = KF.CPU;
    if (result.winner === this.side) this.level += afterWin;
    else if (result.winner !== null) this.level += afterLoss;
    this.level = Math.min(maxLevel, Math.max(minLevel, this.level));
  }

  // Its level right now: lower while it leads on health.
  currentLevel(me, foe) {
    const lead = me.health / me.def.maxHealth - foe.health / foe.def.maxHealth;
    return Math.min(1, Math.max(0, this.level - KF.CPU.leadEase * Math.max(0, lead)));
  }

  read(me, foe, game) {
    const shots = game?.projectiles || [];
    this.look(me, foe, shots);
    const believed = this.believe(me);
    // Its own projectiles it knows exactly; yours, only as it believes them.
    this.shots = [...this.believedShots, ...shots.filter((p) => p.owner === me && p.alive)];
    if (--this.wait <= 0) this.decide(me, believed);

    const toward = believed.x >= me.x ? 1 : -1;
    const input = Cpu.act(this.plan, toward, Math.abs(believed.x - me.x), me, believed);
    if (this.plan.arrived) {
      // Arrived: look again a little sooner than usual.
      this.plan.arrived = false;
      this.wait = Math.min(this.wait, 6);
    }
    this.sight[this.sight.length - 1].input = input;
    return input;
  }

  // --- Seeing ---------------------------------------------------------------

  // Each tick goes into `sight` and is only taken in reactionTicks later.
  // Only what shows on screen is kept: your input buffer is wiped, and the
  // direction you're holding is read off your walk.
  // Your projectiles in flight are part of what shows, and are seen as late.
  look(me, foe, shots = []) {
    const shown = copy(foe);
    shown.buffered = null;
    shown.bufferFrames = 0;
    shown.holdDir = foe.state === 'walk' ? Math.sign(foe.vx) : 0;
    const flying = shots.filter((p) => p.owner === foe && p.alive).map((p) => copyShot(p, shown));
    this.sight.push({ foe: shown, me: copy(me), shots: flying, input: null });
    if (this.sight.length > KF.CPU.reactionTicks) {
      const now = this.sight.shift();
      this.notice(now, this.seen);
      this.seen = now;
    }
  }

  // Where it thinks you are now: the last tick it took in, played forward to
  // the present with you carrying on as you were (no new buttons) and it
  // doing what it actually did. So it knows its own guard stopped your dash,
  // but not that you have just started another one.
  // Unless it's expecting one: when you've been repeating a move and it's
  // ready for the next, it pictures you keeping to your rhythm through the
  // moment it can't see yet, the way a person counts along with a masher.
  // That is a guess from what it has watched, and wrong when you break off.
  // Your projectiles are carried forward the same way (believedShots).
  believe(me) {
    const from = this.seen || this.sight[0];
    const foe = standIn('believed', from.foe);
    const self = standIn('past self', from.me);
    const sim = KF.Game.sandbox([foe, self], from.shots.map((p) => copyShot(p, foe)));
    const habit = this.ready && this.seen ? this.expecting() : null;
    const rhythm = habit ? Cpu.repeat(habit, Math.round(habit.pause), this.free) : null;
    this.along = 0; // how many of the expected moves it pictures you having started since
    const carryOn = { left: foe.holdDir < 0, right: foe.holdDir > 0, pressed: {} };
    // From the tick it took in to this one: what it pressed on each since
    // (this tick's own input isn't decided yet).
    for (const tick of this.seen ? [this.seen, ...this.sight] : this.sight.slice(1)) {
      if (tick.input) sim.advance([rhythm ? rhythm(foe, self) : carryOn, tick.input]);
    }
    this.believedShots = sim.projectiles;
    if (rhythm) this.along = rhythm.started();
    return foe;
  }

  // --- Learning your habits -------------------------------------------------

  // Called with each tick as it's taken in. It files every attack it watches
  // you start, and each time decides whether it'll be on guard for the next.
  notice(now, before) {
    const c = KF.CPU.habit;
    const foe = now.foe;
    const was = before?.foe;
    this.quiet++;
    // How long you've stood free: your rhythm between attacks.
    this.free = was && (was.state === 'idle' || was.state === 'walk') ? this.free + 1 : 0;
    if (!foe.move || !was || (was.move === foe.move && foe.stateFrame >= was.stateFrame)) return;
    // Down + punch while your projectile is still out comes out as a plain
    // punch. From a thrower that is the special again, as near as anyone
    // watching can tell: hold down and mash punch as Hana and every other
    // press is one of these. It's filed with the throws, so the habit reads
    // as what it is.
    const thrower = foe.moves.special?.projectile ? foe.moves.special : null;
    const again = !!thrower && foe.state === 'punch' && foe.grounded && foe.projectileOut;
    // Otherwise, punches and kicks thrown at the air from across the stage
    // aren't part of what you're doing to it.
    const apart = Math.abs(foe.x - now.me.x);
    if (!again && !foe.move.projectile && !foe.move.dashSpeed && apart > reachOf(foe.move) + c.heedPast) return;

    const key = again ? thrower.name : Cpu.keyOf(foe);
    const how = (this.how[key] ||= { key, pause: this.free });
    how.pause = (how.pause + this.free) / 2;
    how.slot = again ? 'special' : foe.state;
    how.air = !foe.grounded;
    if (how.air && was.state === 'jump') how.airFrame = was.stateFrame;
    how.walksIn = was.state === 'walk' && Math.sign(was.vx) === was.facing;
    this.history.push(key);
    if (this.history.length > c.memory) this.history.shift();
    this.quiet = 0;
    // Sure of what's next, it's ready at any level. With only a suspicion,
    // a stronger computer acts on it more often.
    const next = this.expecting();
    const [easy, hard] = c.suspectChance;
    const acts = !next || next.strength >= 1 ? 1 : easy + (hard - easy) * this.currentLevel(now.me, foe);
    this.ready = !!next && this.random() < next.strength * acts * c.readyChance;
  }

  // A move from the ground and the same move from a jump are different habits.
  static keyOf(fighter) {
    return fighter.grounded ? fighter.move.name : `${fighter.move.name} (air)`;
  }

  // What it thinks you'll do next, and how firmly (strength 0..1), or null
  // when you're not predictable enough to act on.
  expecting() {
    const c = KF.CPU.habit;
    if (this.quiet > c.attention) return null; // you stopped; it stops waiting for it
    const guess = Cpu.predict(this.history, c);
    const strength = guess ? Math.min(1, (guess.sure - c.expectFrom) / (c.sureAt - c.expectFrom)) : 0;
    if (strength <= 0) return null;
    // And after that one? The same reasoning, a few moves on: "heart, punch,
    // heart, punch" is expected as that, not as one of them over and over.
    const then = [];
    const line = [...this.history, guess.key];
    for (let n = 0; n < c.lookAhead; n++) {
      const next = Cpu.predict(line.slice(-c.memory), c);
      if (!next || next.sure < c.expectFrom || !this.how[next.key]) break;
      then.push(this.how[next.key]);
      line.push(next.key);
    }
    return { ...this.how[guess.key], strength, then };
  }

  // The projectile a habit throws, now or in the moves expected after it.
  static thrown(foe, habit) {
    const special = foe.moves.special;
    return special?.projectile && [habit, ...(habit.then || [])].some((h) => h.slot === 'special') ? special.projectile : null;
  }

  // The likeliest next attack, from what has followed before: after nothing
  // in particular, after your last attack, and after your last two. So "dash,
  // dash, dash" is a pattern, and so is "dash, kick, dash, kick". `sure` is
  // that move's share of what followed (recent ones count more), less the
  // benefit of the doubt, which is larger the longer the lead-in.
  static predict(history, c) {
    let best = null;
    const n = history.length;
    for (let order = 0; order < c.doubt.length && order < n; order++) {
      const share = {};
      let total = 0;
      for (let i = order; i < n; i++) {
        let follows = true;
        for (let j = 1; j <= order; j++) follows &&= history[i - j] === history[n - j];
        if (!follows) continue;
        const weight = c.recency ** (n - 1 - i);
        share[history[i]] = (share[history[i]] || 0) + weight;
        total += weight;
      }
      for (const [key, weight] of Object.entries(share)) {
        const sure = weight / (total + c.doubt[order]);
        if (!best || sure > best.sure) best = { key, sure };
      }
    }
    return best;
  }

  // --- Deciding -------------------------------------------------------------

  // `foe` is where it believes you are (see believe()), not where you are.
  decide(me, foe) {
    const c = KF.CPU;
    const level = this.currentLevel(me, foe);
    const chance = ([easy, hard]) => this.random() < easy + (hard - easy) * level;
    const [fastest, slowest] = [c.thinkTicks[1], c.thinkTicks[0]];
    const dist = Math.abs(foe.x - me.x);
    // Up close there's more to react to, so it looks more often.
    const think = (slowest + (fastest - slowest) * level) * (dist < 160 ? 0.5 : 1);
    this.wait = Math.max(3, Math.round(think * (0.7 + 0.6 * this.random())));

    // You keep doing the same thing, and it's ready for it this time.
    const habit = this.ready ? this.expecting() : null;
    if (habit && me.state !== 'ko' && foe.state !== 'ko' && dist < Cpu.answerRange(foe, habit)) {
      this.wait = Math.min(this.wait, c.answer.thinkTicks); // it's watching closely now
      // Stuck in a move or in stun for longer than a press is remembered:
      // nothing it could decide now would come out. Think when it could.
      const stuck = Cpu.stuckFor(me) - KF.CONFIG.inputBufferFrames;
      if (stuck > 0) {
        this.wait = stuck;
        this.plan = Cpu.idlePlan(); // and drop what it was about to press
        return;
      }
      const reply = this.answer(me, foe, habit);
      if (reply) {
        this.plan = reply;
        return;
      }
    }

    const plan = (this.plan = Cpu.idlePlan());
    const attacking = foe.move && foe.attackPhase !== 'recovery';
    const reach = foe.move?.dashSpeed ? 280 : 170;
    const busy = me.state !== 'idle' && me.state !== 'walk';
    // Its ranges, from its own moves and how wide you are: a little inside
    // where the kick and the punch connect.
    const half = foe.def.width / 2;
    const kickRange = reachOf(me.moves.kick) + half - 7;
    const punchRange = reachOf(me.moves.punch) + half - 10;
    const special = me.canSpecial ? me.moves.special : null;

    // Something is coming: hold back to block.
    if (attacking && dist < reach && chance(c.blockChance)) {
      plan.moves.push({ dir: -1, ticks: 24 });
      return;
    }
    if (busy) return;

    // A projectile is on its way. Keep coming until it's nearly here, then
    // guard it; or, now and then, jump it.
    const shot = this.incoming(me);
    if (shot) {
      const speed = perTick(shot);
      const gap = Math.abs(shot.x - me.x) - half - shot.move.projectile.w / 2;
      const eta = Math.round(gap / speed); // if it stood still
      // One it has learned to expect (you keep throwing them) it takes
      // seriously whether or not it was set for it this time.
      const known = this.expecting();
      const wise = known && Cpu.thrown(foe, known) ? known.strength * c.habit.readyChance : 0;
      if (eta <= c.shotHeed && (this.random() < wise || chance(c.blockChance))) {
        if (eta >= 12 && eta <= 22 && chance(c.dodgeChance)) {
          plan.moves.push({ dir: 1, ticks: 30 });
          plan.presses.push({ action: 'up', at: 0 });
        } else {
          // Walking at it brings it sooner: stop with a few ticks in hand.
          const closing = speed + me.def.walkSpeed * KF.CONFIG.step;
          const walk = Math.max(0, Math.floor((gap - c.guardEarly * speed) / closing));
          if (walk) plan.moves.push({ dir: 1, ticks: walk });
          plan.moves.push({ dir: -1, ticks: Math.ceil((gap - walk * closing) / speed) + 10 });
        }
        this.wait = Math.max(this.wait, Math.min(eta + 6, 30)); // see it through
        return;
      }
    }

    // The opponent missed up close and is stuck recovering: hit back.
    if (foe.attackPhase === 'recovery' && dist < kickRange && chance(c.punishChance)) {
      plan.presses.push({ action: dist < punchRange ? 'punch' : 'kick', at: 0 });
      return;
    }

    if (dist < kickRange) {
      if (chance(c.attackChance)) {
        plan.presses.push({ action: dist < punchRange && this.random() < 0.6 ? 'punch' : 'kick', at: 0 });
      } else if (this.random() < 0.3) {
        plan.moves.push({ dir: -1, ticks: 14 }); // step back
      }
      return;
    }

    // Its special, where it works: a projectile from far off but within its
    // carry, a dash from where the dash arrives.
    // The longer a throw ties it up, the further off it wants to be, and
    // never where your dash would get there before it's away.
    const shootFrom = special && Math.max(c.shootFrom * (special.startup + special.active + special.recovery), Cpu.lunge(foe) + half + c.shootClear);
    if (special?.projectile && dist > shootFrom && dist < carryOf(special) + half - 20 && chance(c.rocketChance)) {
      plan.down = true;
      plan.presses.push({ action: 'punch', at: 0 });
      return;
    }
    if (special?.dashSpeed && dist > c.dashFrom[0] && dist < c.dashFrom[1]) {
      // Into your recovery if you've just missed, otherwise as a gamble.
      const punish = foe.attackPhase === 'recovery' && !foe.move.projectile;
      if (punish ? chance(c.punishChance) : chance(c.dashChance)) {
        plan.down = true;
        plan.presses.push({ action: 'punch', at: 0 });
        return;
      }
    }

    if (dist < 280 && chance(c.jumpChance)) {
      plan.moves.push({ dir: 1, ticks: 30 });
      plan.presses.push({ action: 'up', at: 0 }, { action: 'kick', at: 16 });
      return;
    }

    // Walk in to a little inside punch range, or now and then just wait.
    if (this.random() < 0.85) {
      plan.moves.push({ dir: 1, ticks: 90, stopAt: punchRange - 10 + this.random() * (kickRange - punchRange + 5) });
    }
  }

  // How far ahead of its feet a fighter's dash special can land a hit (0 if
  // it has none, or can't use it now).
  static lunge(f) {
    const dash = f.canSpecial && f.moves.special.dashSpeed ? f.moves.special : null;
    return dash ? dash.dashSpeed * KF.CONFIG.step * dash.active + reachOf(dash) : 0;
  }

  // Your nearest projectile still on its way to it, or null.
  incoming(me) {
    let nearest = null;
    for (const p of this.believedShots) {
      if (!p.alive || (me.x - p.x) * p.dir <= 0) continue; // spent, or already past
      if (!nearest || Math.abs(p.x - me.x) < Math.abs(nearest.x - me.x)) nearest = p;
    }
    return nearest;
  }

  // How close you must be for a habit to be worth answering: striking
  // distance, or as far as your projectile carries if that's the habit.
  static answerRange(foe, habit) {
    const c = KF.CPU.answer;
    return Cpu.thrown(foe, habit) ? Math.max(c.range, carryOf(foe.moves.special) + c.rangePast) : c.range;
  }

  // Ticks until a fighter on the ground can act again (0 if it can now).
  static stuckFor(f) {
    if (f.state === 'hurt') return f.hitstun;
    if (f.state === 'block') return f.blockstun;
    if (f.move && f.grounded) return f.move.startup + f.move.active + f.move.recovery - f.stateFrame;
    return 0;
  }

  // --- Answering a habit ----------------------------------------------------

  // "If you do that again, what works?" It tries each reply it could make
  // against you repeating the habit, at once or after a pause, on a copy of
  // the fight that follows the real rules (KF.Game.sandbox), and takes the
  // one that trades best across them. Returns null when nothing beats
  // carrying on as usual.
  answer(me, foe, habit) {
    // You might go again at once, or after your usual pause.
    const c = KF.CPU.answer;
    const [shortest, longest] = c.pause;
    const pauses = [0, Math.round(Math.min(longest, Math.max(shortest, habit.pause)))];
    // A thrown habit is answered from further off, over a longer look ahead
    // (the projectile has to arrive), and getting closer counts for something:
    // it can't be punished from where it's thrown.
    const thrown = Cpu.thrown(foe, habit);
    const dist = Math.abs(foe.x - me.x);
    const horizon = thrown
      ? Math.min(c.horizonMax, Math.max(c.horizon, foe.moves.special.startup + Math.ceil(dist / (thrown.speed * KF.CONFIG.step)) + 14))
      : c.horizon;
    let best = null;
    for (const reply of this.replies(me, !!thrown || this.shots.length > 0)) {
      // It can't know your timing, so a reply is judged mostly by how it
      // does when the timing goes against it, not by its best case.
      const scores = pauses.map((pause) => this.imagine(me, foe, reply, habit, pause, horizon, thrown ? c.ground : 0));
      const score = Math.min(...scores) + c.hope * scores.reduce((a, b) => a + b) / scores.length;
      if (!best || score > best.score) best = { reply, score };
    }
    // The first reply is "do nothing". If nothing does better, there's
    // nothing to answer right now.
    const { reply } = best;
    return reply.moves.length || reply.presses.length || reply.counter ? reply : null;
  }

  // Replies worth trying: do nothing; hold its guard; hold its guard and hit
  // back once the attack is blocked or misses; strike first, now or in a
  // moment; a jump-in kick; its special. With something in the air (`ranged`),
  // also: come forward a few steps, and jump forward over it.
  replies(me, ranged = false) {
    const c = KF.CPU.answer;
    const plan = (fields) => ({ ...Cpu.idlePlan(), ...fields });
    const guard = () => [{ dir: -1, ticks: c.guardTicks }];
    const list = [plan({}), plan({ moves: guard() })];
    for (const counter of c.counters) list.push(plan({ counter }));
    for (const at of c.strikeFirst) {
      for (const action of ['kick', 'punch']) list.push(plan({ presses: [{ action, at }] }));
    }
    list.push(plan({ moves: [{ dir: 1, ticks: c.stepIn }], presses: [{ action: 'kick', at: c.stepIn }] }));
    list.push(plan({ moves: [{ dir: 1, ticks: 30 }], presses: [{ action: 'up', at: 0 }, { action: 'kick', at: 16 }] }));
    if (me.canSpecial) list.push(plan({ down: true, presses: [{ action: 'punch', at: 0 }] }));
    if (ranged) {
      for (const ticks of c.advance) list.push(plan({ moves: [{ dir: 1, ticks }] }));
      list.push(plan({ moves: [{ dir: 1, ticks: 30 }], presses: [{ action: 'up', at: 0 }] }));
    }
    return list;
  }

  // Play one reply out against the habit and score it: damage dealt, less
  // damage taken (weighted a little heavier: when in doubt, don't get hit),
  // plus `ground` for each px it ends up closer.
  imagine(me, foe, reply, habit, pause, horizon = KF.CPU.answer.horizon, ground = 0) {
    const c = KF.CPU.answer;
    const you = standIn('you', foe);
    const self = standIn('self', me);
    const shots = this.shots.map((p) => copyShot(p, p.owner === me ? self : you));
    const sim = KF.Game.sandbox([you, self], shots);
    const plan = { ...reply, moves: reply.moves.map((leg) => ({ ...leg })), presses: reply.presses.map((p) => ({ ...p })) };
    const yours = Cpu.repeat(habit, pause, 0, this.along);
    const acts = reply.moves.length || reply.presses.length || reply.counter;
    const apart = Math.abs(you.x - self.x);
    for (let t = 0; t < horizon && you.health > 0 && self.health > 0; t++) {
      const toward = you.x >= self.x ? 1 : -1;
      const done = acts && !plan.moves.length && !plan.presses.length && !plan.counter;
      const input = Cpu.act(plan, toward, Math.abs(you.x - self.x), self, you);
      // Once the reply is done it would think again; assume it then guards,
      // so a reply isn't marked down for what comes after it.
      if (done) input[toward > 0 ? 'left' : 'right'] = true;
      sim.advance([yours(you, self), input]);
    }
    const closer = ground ? ground * Math.max(0, apart - Math.abs(you.x - self.x)) : 0;
    return (foe.health - you.health) - c.caution * (me.health - self.health) + closer;
  }

  // You, as it expects you: the expected move as soon as you can, or `pause`
  // ticks after that, then the moves expected to follow it, each after its
  // own usual pause. `free`: how long you've stood free already. `skip`: how
  // many of those moves you're pictured as having started already.
  static repeat(habit, pause, free = 0, skip = 0) {
    const line = [habit, ...(habit.then || [])];
    let started = skip;
    let last;
    const yours = (you, other) => {
      // A move that has begun since the last tick was the one expected; on to the next.
      if (last !== undefined && you.move && you.move !== last) started++;
      last = you.move;
      const now = line[Math.min(started, line.length - 1)];
      const wait = started === skip ? pause : Math.round(now.pause);
      const input = NEUTRAL();
      const idle = you.state === 'idle' || you.state === 'walk';
      free = idle ? free + 1 : 0;
      if (now.walksIn) input[other.x >= you.x ? 'right' : 'left'] = true;
      const press = (action) => {
        input[action] = true;
        input.pressed[action] = true;
      };
      const button = now.slot === 'kick' ? 'kick' : 'punch';
      if (now.air) {
        if (idle && free > wait) press('up');
        else if (you.state === 'jump' && you.stateFrame >= (now.airFrame ?? 14)) press(button);
      } else if (wait ? idle && free > wait : true) {
        input.down = now.slot === 'special';
        press(button);
      }
      return input;
    };
    yours.started = () => started;
    return yours;
  }
};
})();
