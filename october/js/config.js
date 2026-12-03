// Global namespace shared by every script. We use plain <script> tags rather
// than ES modules so index.html works when opened straight from disk.
window.KF = window.KF || {};

// All gameplay tuning lives in this file.
KF.CONFIG = {
  width: 960,               // logical canvas size; the canvas is scaled to fit the window
  height: 540,
  groundY: 480,             // y of the floor; fighters' feet rest here
  stageMargin: 24,          // pushboxes and K.O. bodies can't get closer than this to the screen edges
  wallPadding: 4,           // nor can the art: a fighter's `backReach` stops this far from the edge

  tickRate: 60,             // the simulation runs at a fixed 60 ticks per second
  get step() { return 1 / this.tickRate; },

  gravity: 2800,            // px/s²
  groundFriction: 0.85,     // per-tick velocity multiplier while sliding from a hit
  backwalkRatio: 0.75,      // walking away from the opponent is slower
  koLaunch: 650,            // upward velocity when knocked out
  koWallSlide: 10,          // px per tick a knocked-out body eases off the wall (see Game.separate)
  blockPushRatio: 0.8,      // a blocked hit pushes back this fraction of its knockback

  roundSeconds: 60,
  introFrames: 70,          // "READY?" banner before players get control
  koDelayFrames: 90,        // pause after the round ends before the results screen
  koSlowMoFrames: 30,       // ticks of slow motion right after a K.O.
  hitstopFrames: 5,         // both fighters freeze briefly on impact
  blockstopFrames: 3,       // shorter freeze when the hit is blocked
  inputBufferFrames: 8,     // a button pressed this many ticks early still comes out
  landSquashFrames: 8,      // ticks of squash after touching down (visual only)

  uiFont: '"Arial Black", Impact, "Helvetica Neue", sans-serif',
};

// Attack frame data, in ticks (1/60 s).
// Hitboxes are relative to the fighter's feet, for a fighter facing right.
// A fighter can override them with `hitboxes` traced from its own art.
// `chip` is the damage that still goes through a block, `blockstun` how long
// the defender stays stuck blocking. `spark` picks the hit effect (default 'hit').
KF.MOVES = {
  punch: {
    startup: 4, active: 4, recovery: 9,
    damage: 6, chip: 1, hitstun: 14, blockstun: 10, knockback: 260,
    hitbox: { x: 20, y: -126, w: 64, h: 24 },
  },
  kick: {
    startup: 8, active: 5, recovery: 15,
    damage: 10, chip: 2, hitstun: 20, blockstun: 14, knockback: 420,
    hitbox: { x: 16, y: -84, w: 88, h: 28 },
  },

  // Specials (down + punch). Each fighter names its own in `special`.
  // Kurai: a short dash wrapped in teal lightning; the hitbox moves with him.
  lightningDash: {
    startup: 7, active: 12, recovery: 16,
    damage: 12, chip: 3, hitstun: 22, blockstun: 16, knockback: 480,
    dashSpeed: 780,         // px/s forward during the active ticks (~155 px), stops on contact
    spark: 'lightning',
    hitbox: { x: 0, y: -116, w: 76, h: 92 },
  },
  // Robot: fires its fist like a rocket. The fist is a projectile; the move
  // itself has no hitbox. One fist in flight at a time.
  rocketFist: {
    startup: 14, active: 1, recovery: 30,
    damage: 10, chip: 2, hitstun: 20, blockstun: 14, knockback: 380,
    spark: 'explosion',
    hitbox: null,
    // Launch point (feet-relative, facing right) is the fist's center in
    // robot/punch.png; it must match `fist` in sprite-view.js. w/h is its hitbox.
    projectile: { x: 80, y: -75, w: 30, h: 26, speed: 660, range: 440 },
  },
};

// Character roster. `view` picks the renderer in KF.views (see README).
// `width`/`height` are the pushbox (how close fighters can stand, and whether a
// jump clears the opponent). `hurtboxes` (per state) and `hitboxes` (per move)
// were traced from the sprites with the debug overlay; all are relative to the
// feet, for a fighter facing right. `koHalfWidth` is how far the K.O. pose
// reaches either side of the feet (from the sprite README), so a knocked-out
// fighter always lands fully on screen. `backReach` is how far the art reaches
// behind the feet in its widest standing pose, so a fighter backed into a
// corner stays fully on screen. `palette` colors the placeholder fallback.
KF.FIGHTERS = {
  kurai: {
    name: 'KURAI',
    maxHealth: 100,
    width: 72,
    height: 150,
    koHalfWidth: 89,
    backReach: 80,          // the tail, in walk.png
    walkSpeed: 250,
    jumpSpeed: 980,
    jumpForwardSpeed: 280,
    special: 'lightningDash',
    view: 'kurai',
    // Head and body; the ear tips and the tail are left out.
    // Block uses the idle pose, special the punch pose.
    hurtboxes: {
      idle:    { x: -36, y: -128, w: 72, h: 128 },
      walk:    { x: -36, y: -128, w: 76, h: 128 },
      jump:    { x: -26, y: -128, w: 66, h: 128 },
      punch:   { x: -36, y: -128, w: 72, h: 128 },
      kick:    { x: -30, y: -128, w: 66, h: 128 },
      special: { x: -36, y: -128, w: 72, h: 128 },
      hurt:    { x: -40, y: -120, w: 74, h: 120 },
      block:   { x: -36, y: -128, w: 72, h: 128 },
    },
    hitboxes: {
      punch: { x: 36, y: -82, w: 38, h: 22 },  // wrist to knuckles
      kick:  { x: 52, y: -72, w: 44, h: 30 },  // shin to toes
    },
    palette: { gi: '#1b2238', giShade: '#0e1322', skin: '#34406a', skinShade: '#232c4a', trim: '#2fe0d6' },
  },
  robot: {
    name: 'ROBOT',
    maxHealth: 100,
    width: 72,
    height: 150,
    koHalfWidth: 94,
    backReach: 89,          // the back hand flung out in hit.png
    walkSpeed: 250,
    jumpSpeed: 980,
    jumpForwardSpeed: 280,
    special: 'rocketFist',
    view: 'robot',
    // Head crest and body; the back hand flung out in the hit pose is left out.
    hurtboxes: {
      idle:    { x: -36, y: -140, w: 72, h: 140 },
      walk:    { x: -36, y: -140, w: 72, h: 140 },
      jump:    { x: -30, y: -140, w: 66, h: 140 },
      punch:   { x: -36, y: -140, w: 72, h: 140 },
      kick:    { x: -44, y: -140, w: 72, h: 140 },
      special: { x: -36, y: -140, w: 72, h: 140 },
      hurt:    { x: -52, y: -132, w: 86, h: 132 },
      block:   { x: -36, y: -140, w: 72, h: 140 },
    },
    hitboxes: {
      // Same reach as Kurai's punch (74 px), so the longer arm in the art
      // doesn't outrange him. The drawn fist goes ~20 px further.
      punch: { x: 36, y: -88, w: 38, h: 26 },
      kick:  { x: 52, y: -79, w: 44, h: 28 },
    },
    palette: { gi: '#f2f2f2', giShade: '#b9bcc4', skin: '#ff8a1f', skinShade: '#c65f0a', trim: '#2a2c33' },
  },
};

// Who plays whom, and with which keys. Codes are physical key positions
// (KeyboardEvent.code), so WASD stays in the same place on AZERTY keyboards.
KF.PLAYERS = [
  {
    fighter: 'kurai',
    controls: { left: 'KeyA', right: 'KeyD', up: 'KeyW', down: 'KeyS', punch: 'KeyF', kick: 'KeyG' },
  },
  {
    fighter: 'robot',
    controls: { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', punch: 'KeyK', kick: 'KeyL' },
  },
];

// The computer opponent in 1 PLAYER mode (js/cpu.js). Each [easy, hard] pair
// is blended by its level, 0..1. The level starts low, drops after every
// round the CPU wins and rises after every round it loses, so a first-time
// player gets close fights instead of a wall. Within a round it also eases
// off while it's ahead on health.
KF.CPU = {
  startLevel: 0.55,
  minLevel: 0,
  maxLevel: 1,
  afterWin: -0.2,             // level change after the CPU wins a round
  afterLoss: 0.1,             // ...and after it loses one (so it settles where you win ~2 rounds in 3)
  leadEase: 0.6,              // level drops by this × its health lead (0..1) during a round

  thinkTicks: [36, 7],        // ticks between decisions: its reaction time (halved up close)
  attackChance: [0.25, 0.95], // in range: attack rather than wait
  blockChance: [0.04, 0.65],  // an attack is coming: block it
  punishChance: [0.1, 0.9],   // you whiffed up close: hit back
  rocketChance: [0.12, 0.3],  // far away with the fist ready: fire it
  jumpChance: [0.03, 0.12],   // mid range: jump in with a kick
};
