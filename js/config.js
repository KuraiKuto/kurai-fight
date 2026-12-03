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

  roundsToWin: 2,           // a match is the first to this many rounds (best of three)
  roundSeconds: 60,
  introFrames: 70,          // "ROUND 1" banner before players get control
  koDelayFrames: 90,        // pause after the round ends before the results screen
  koSlowMoFrames: 30,       // ticks of slow motion right after a K.O.
  hitstopFrames: 5,         // both fighters freeze briefly on impact
  blockstopFrames: 3,       // shorter freeze when the hit is blocked
  inputBufferFrames: 8,     // a button pressed this many ticks early still comes out
  landSquashFrames: 8,      // ticks a fighter spends settling after a jump lands (visual only)
  winPoseDelay: 10,         // ticks of anticipation before the winner's victory pose (visual only)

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
    // It hits less hard than a kick and throws the opponent well clear: the
    // dash buys him the way in, not a free follow-up (see QA.md, balance).
    damage: 9, chip: 3, hitstun: 22, blockstun: 16, knockback: 760,
    label: 'Dash',          // on the phone's special button
    dashSpeed: 780,         // px/s forward during the active ticks (~155 px), stops on contact
    spark: 'lightning',
    hitbox: { x: 0, y: -116, w: 76, h: 92 },
  },
  // Robot: fires its fist like a rocket. The fist is a projectile; the move
  // itself has no hitbox. One fist in flight at a time.
  rocketFist: {
    startup: 14, active: 1, recovery: 30,
    damage: 13, chip: 2, hitstun: 20, blockstun: 14, knockback: 380,
    label: 'Rocket',
    spark: 'explosion',
    hitbox: null,
    // Launch point (feet-relative, facing right) is the fist's center in
    // robot/punch.png; it must match `fist` in sprite-view.js. w/h is its hitbox.
    // `kind` picks how it looks and sounds in flight (effects.js, game.js).
    projectile: { x: 80, y: -75, w: 30, h: 26, speed: 740, range: 440, kind: 'rocket' },
  },
  // Hana: a swipe on her tablet sends a pixel heart from her fingertip. Quick
  // to throw and quick to throw again, but it flies slower and less far than
  // the rocket and hits a little lighter. One heart in flight at a time.
  // Start-up, recovery and range are the art lead's; the speed is not (they
  // proposed 600): at 500 a quick opponent can see it coming, which is what
  // keeps her level with the others in expert hands (QA.md, balance).
  pixelHeart: {
    startup: 12, active: 1, recovery: 20,
    damage: 12, chip: 1, hitstun: 16, blockstun: 10, knockback: 220,
    label: 'Heart',
    spark: 'heart',
    hitbox: null,
    // Starts with its trailing edge on the fingertip in hana/special.png.
    projectile: { x: 87, y: -79, w: 30, h: 20, speed: 500, range: 360, kind: 'heart' },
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
// `style` is the line under its name on the select screen, `portrait` the
// square of its idle drawing that holds its whole head, shown there.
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
    style: 'Rushes in behind a lightning dash',
    portrait: [158, 78, 200],   // his head in idle.png, ear tips to chin: [left, top, side] in source px
    view: 'kurai',
    voice: 'kurai',    // how it sounds (steps, being hit); see KF.Audio
    // Head and body; the ear tips and the tail are left out.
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
    style: 'Hits hard from afar with a rocket fist',
    portrait: [166, 78, 200],
    view: 'robot',
    voice: 'robot',    // how it sounds (steps, being hit); see KF.Audio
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
  // The light one: quicker on her feet and in the air than the other two,
  // with a heart she can throw again and again. She pays for it in health,
  // in how hard her hits land and in a kick that doesn't reach as far.
  hana: {
    name: 'HANA',
    maxHealth: 100,
    width: 72,
    height: 150,
    koHalfWidth: 79,
    backReach: 89,          // the tail, in hit.png
    walkSpeed: 290,
    jumpSpeed: 1040,
    jumpForwardSpeed: 310,
    special: 'pixelHeart',
    style: 'Quick on her feet, with a heart to throw',
    portrait: [162, 78, 208],
    view: 'hana',
    voice: 'hana',
    // Head and hoodie; the ear tips and the tail are left out.
    hurtboxes: {
      idle:    { x: -34, y: -126, w: 68, h: 126 },
      walk:    { x: -34, y: -126, w: 70, h: 126 },
      jump:    { x: -28, y: -122, w: 62, h: 122 },
      punch:   { x: -34, y: -126, w: 68, h: 126 },
      kick:    { x: -32, y: -128, w: 66, h: 128 },
      special: { x: -34, y: -128, w: 68, h: 128 },
      hurt:    { x: -44, y: -120, w: 72, h: 120 },
      block:   { x: -34, y: -124, w: 68, h: 124 },
    },
    hitboxes: {
      punch: { x: 36, y: -78, w: 38, h: 22 },  // the same 74 px as the others
      // Her leg is shorter: the drawn foot reaches 82 px, the others' 95. The
      // box gives her 90, a toe's length past the art, where the fights with
      // the others came out even; at 82 she lost most of them.
      kick:  { x: 44, y: -70, w: 46, h: 28 },
    },
    palette: { gi: '#b99be8', giShade: '#8a6cc0', skin: '#f6f1f4', skinShade: '#cfc3d8', trim: '#ff6fb1' },
  },
};

// Each player's keys, and the fighter they start on (the select screen
// changes it). Codes are physical key positions (KeyboardEvent.code), so WASD
// stays in the same place on AZERTY keyboards.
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
  startLevel: 0.7,
  minLevel: 0,
  maxLevel: 1,
  afterWin: -0.2,             // level change after the CPU wins a round
  afterLoss: 0.12,            // ...and after it loses one (so it settles where you win ~5 rounds in 8: 7 matches in 10)
  leadEase: 0.6,              // level drops by this × its health lead (0..1) during a round

  thinkTicks: [36, 7],        // ticks between decisions: its reaction time (halved up close)
  attackChance: [0.25, 0.95], // in range: attack rather than wait
  blockChance: [0.04, 0.65],  // an attack is coming: block it
  punishChance: [0.1, 0.9],   // you whiffed up close: hit back
  rocketChance: [0.3, 0.3],   // far away with a projectile ready (rocket, heart): throw it (as readily at any level)
  shootFrom: 7.1,             // ...from at least this far per tick the throw takes (320 px for the rocket), within its carry
  shootClear: 12,             // ...and this far beyond where the opponent's dash lands, if they have one
  dashChance: [0.04, 0.14],   // mid range with a dash ready: go for it
  dashFrom: [150, 235],       // ...from between these distances, where the dash arrives
  jumpChance: [0.03, 0.12],   // mid range: jump in with a kick
  shotHeed: 30,               // a projectile this many ticks away or nearer gets its attention
  dodgeChance: [0.05, 0.35],  // ...and is jumped rather than blocked this often
  guardEarly: 4,              // it stops walking to guard a projectile this many ticks before it lands

  // It sees the fight this many ticks late (0.2 s), at every level: about as
  // fast as a person reacts to something they're waiting for.
  reactionTicks: 12,

  // Noticing what you repeat (Cpu.predict). It guesses your next attack from
  // your last few; `sure` is 0..1.
  habit: {
    memory: 12,               // how many of your attacks it remembers
    heedPast: 170,            // a punch or kick from further than this beyond its reach isn't counted
    lookAhead: 3,             // it pictures this many moves beyond the next, when they're as predictable
    recency: 0.85,            // each one further back counts this much less
    doubt: [0.6, 0.5, 0.5],   // held against a guess made from nothing / your last attack / your last two
    expectFrom: 0.6,          // it starts to expect the move when this sure...
    sureAt: 0.75,             // ...and fully does at this: the same move twice running gets there
    readyChance: 0.9,         // even when sure, it still falls for it now and then
    suspectChance: [0.35, 1], // when only part sure, how often it acts on it, [easy, hard]
    attention: 240,           // ticks without an attack before it stops waiting for one
  },

  // Answering a habit: it imagines you repeating the move and tries replies.
  answer: {
    range: 380,               // only bother when you're this close...
    rangePast: 60,            // ...or, if the habit is a projectile, this far beyond where it carries
    thinkTicks: 8,            // it re-thinks this often while it expects something
    horizon: 46,              // how many ticks ahead it imagines...
    horizonMax: 80,           // ...or up to this many, to see a projectile arrive
    ground: 0.03,             // against a projectile habit, each px closer is worth this much damage
    advance: [10, 20],        // replies to a projectile: walk in this many ticks (then guard)
    pause: [8, 20],           // you might repeat at once or after your usual pause, taken to be within these
    caution: 1.2,             // damage taken weighs this much against damage dealt
    hope: 0.25,               // a reply's average case counts this much next to its worst
    guardTicks: 24,           // replies: how long it holds its guard...
    counters: [               // ...and what it hits back with after a block or a miss
      { strike: 'kick', stepIn: 0 }, { strike: 'punch', stepIn: 0 }, { strike: 'kick', stepIn: 6 },
    ],
    strikeFirst: [0, 8],      // or it strikes first, this many ticks from now...
    stepIn: 6,                // ...or after stepping in this long
  },
};
