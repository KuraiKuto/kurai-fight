// A projectile in flight (the robot's rocket fist, Hana's pixel heart). Like
// Fighter, it never draws itself: the owner's view draws it (drawProjectile)
// and KF.Effects adds what trails behind it. The game moves it and checks it
// against the opponent.
KF.Projectile = class Projectile {
  constructor(owner, move) {
    const spec = move.projectile;
    this.owner = owner;
    this.move = move;
    this.kind = spec.kind;                   // 'rocket' | 'heart': how it looks and sounds
    this.dir = owner.facing;                 // 1 = flying right, -1 = left
    this.x = owner.x + this.dir * spec.x;    // center
    this.y = owner.y + spec.y;
    this.startX = this.x;
    this.age = 0;                            // ticks in flight
    this.alive = true;
  }

  get hitbox() {
    const { w, h } = this.move.projectile;
    return { x: this.x - w / 2, y: this.y - h / 2, w, h };
  }

  // True once it has flown its full range and should fizzle out.
  get spent() {
    return Math.abs(this.x - this.startX) >= this.move.projectile.range;
  }

  update() {
    this.x += this.dir * this.move.projectile.speed * KF.CONFIG.step;
    this.age++;
  }
};
