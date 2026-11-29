/* ===========================================================================
   Jim's Levels - phone edition: the game engine.

   Forked from the repository's index.html (the web version, which is left
   untouched).  Physics, guard AI, holes, timing and sound are unchanged; the
   art is new (chunky 10x11 tiles in the spirit of the Apple ][), and the
   level/HUD/writeup plumbing is replaced by hooks that ui.js fills in.

   Code, pixel art, sound synthesis (c) 2026 Jim Pivarski.  BSD 3-Clause
   License; see LICENSE.  Mechanics reimplemented from the 1983 original by
   Douglas E. Smith (Broderbund).  "Lode Runner" is a trademark of Tozai
   Games; this project is unaffiliated with any rights holder.
   =========================================================================== */
"use strict";

const DEBUG = /[?&]debug\b/.test(location.search);

/* ========================================================================
   Geometry.  Physics runs in 40x40 "logical units" per tile, moved 8 units
   at a time, so an actor crosses a tile in exactly 5 steps - the same 5 in
   both axes, which is what the 1984 Macintosh original does: its offsets are
   bytes in [0,4] with the tile centre at 2, stepped by one per tick, running,
   climbing, hanging and falling alike.  There is no separate fall speed.
   The 10x12 pixel art is a completely separate concern, mapped at draw time,
   so one step is exactly 2 art pixels across and 2.4 down.
   ======================================================================== */
const TW = 28, TH = 16;              // playfield, in tiles
const AW = 10, AH = 12;              // art pixels per tile
const LW = 40, LH = 40;              // logical units per tile
const W2 = 20, H2 = 20, W4 = 10, H4 = 10;
const XMOVE = 8, YMOVE = 8;

/* The original is paced by a VBL task: it arms a counter with the Options
   menu's speed setting and spins until the 60.15 Hz retrace has counted it
   down.  The three menu settings are delays of 2, 3 and 4 retraces, so what
   the setting changes is the tick RATE and nothing else - every count below,
   and every count in ticks anywhere in this file, is the same at any speed.
   `-` and `+` pick between three of them here on the same principle.  High is
   the original's fastest setting, low is half of it, and mid - the default -
   is the average of the two.  (The original's middle setting was 2/3, not
   3/4, if you ever want to match it exactly.) */
const BASE_TICK_MS = 2000 / 60.15;         /* HI: 60.15/2 ticks per second */
const SPEEDS = [{ name: "low", rate: 0.5 },
                { name: "mid", rate: 0.75 },
                { name: "high",  rate: 1 }];
let speedIndex = 1;                        /* MID */
let TICK_MS = BASE_TICK_MS / SPEEDS[speedIndex].rate;

/* Shooting is the one place this deliberately departs from the original, which
   took 24 ticks and - worse - re-validated the shot every tick and abandoned
   it if a guard stepped into the debris tile.  That is what made firing with
   apparently plenty of time still get you killed.  Here the hole is real from
   the instant the shot goes off and the dig is half as long, so firing is a
   reliable defence.  Both changes only ever make the game easier, so a level
   that was solvable on the original still is.  See FINDINGS.md section 14. */
const DIG_TICKS   = 12;   // runner frozen this long while shooting
const HOLE_TICKS  = 180;  // how long a hole stays fully open, after the dig
const HOLE_WARN   = 20;   // refill art plays over the final N ticks
const SHAKE_MOVES = 38;   // guard's hole countdown - in guard MOVES, not ticks
const SHAKE_WOBBLE = 12;  // ... at or below this it wobbles in place
const SHAKE_CLIMB  = 6;   // ... at or below this it climbs out
const BORN_TICKS  = 20;   // materialising, counted every tick
const DIE_TICKS   = 30;   // death animation, then the level reloads

/* Horizontal offsets the original walks a trapped guard through while it
   wobbles, indexed by (shakeLeft - SHAKE_CLIMB - 1).  Straight out of the
   6-byte table at CODE 1 + 0x1eb0 - there it reads 2,1,2,3,2,1 against a
   centre of 2, which is these signed offsets times our 8 units per step. */
const WOBBLE = [0, -8, 0, 8, 0, -8];

/* Tiles */
const EMPTY=0, BRICK=1, STEEL=2, LADDER=3, ROPE=4, TRAP=5, HLADDER=6,
      GOLD=7, GUARD=8, RUNNER=9;
const CHAR2TILE = {".":EMPTY, "#":BRICK, "=":STEEL, "H":LADDER, "-":ROPE,
                   "X":TRAP, "S":HLADDER, "$":GOLD, "G":GUARD, "P":RUNNER};

/* Actions */
const A_STOP=0, A_LEFT=1, A_RIGHT=2, A_UP=3, A_DOWN=4, A_FALL=5,
      A_IN_HOLE=6, A_CLIMB_OUT=7, A_REBORN=8;

/* ========================================================================
   Sprite art.  Every grid is exactly AH=12 rows of exactly AW=10 characters
   - chunky, in the spirit of an Apple ][ tile, drawn fresh for this file.
   12 rows is what lets everything repeat evenly from tile to tile: ladder
   rungs every 4 rows, and two equal 5-row brick courses.
   "." is transparent; every other character indexes a palette below.
   Left-facing poses are generated by mirroring at atlas-build time.

   The terrain is designed so that every block type differs in BOTH colour
   and texture, which is what makes them tell apart at a glance on a phone:
     brick  - blue, symmetric running bond: every brick 8 px long, every
              joint 2 px, so a wall's two ends stagger alike
     trap   - the brick exactly, drawn a shade darker (80%); a revealed
              trap is darker still (50%), so a careful look shows it
     steel  - a light grey slab with a bevel and no mortar at all
     ladder - white rails and rungs; rope - one thin pale line
     gold   - a yellow chest
   ======================================================================== */
const ROPE_ROW = 2;     /* the rope's row in its tile, where hanging hands go */
const ART = {

/* ---- terrain ----------------------------------------------------------- */

brick: ["caaaaaaaac",
        "caaaaaaaac",
        "caaaaaaaac",
        "caaaaaaaac",
        "caaaaaaaac",
        "cccccccccc",
        "aaaaccaaaa",
        "aaaaccaaaa",
        "aaaaccaaaa",
        "aaaaccaaaa",
        "aaaaccaaaa",
        "cccccccccc"],


steel: ["dddddddddf",
        "deeeeeeeef",
        "deeeeeeeef",
        "deeeeeeeef",
        "deeeeeeeef",
        "deeeeeeeef",
        "deeeeeeeef",
        "deeeeeeeef",
        "deeeeeeeef",
        "deeeeeeeef",
        "deeeeeeeef",
        "ffffffffff"],

ladder: [".g......g.",
         ".gggggggg.",
         ".g......g.",
         ".g......g.",
         ".g......g.",
         ".gggggggg.",
         ".g......g.",
         ".g......g.",
         ".g......g.",
         ".gggggggg.",
         ".g......g.",
         ".g......g."],

rope: ["..........",
       "..........",
       "hhhhhhhhhh",
       "..........",
       "..........",
       "..........",
       "..........",
       "..........",
       "..........",
       "..........",
       "..........",
       ".........."],

gold:  ["..........",
        "..........",
        "..........",
        "..........",
        "..........",
        ".mmmmmmmm.",
        ".mkkkkkkm.",
        ".mmmmmmmm.",
        ".mllllllm.",
        ".mllmmllm.",
        ".mllllllm.",
        ".mmmmmmmm."],

/* ---- actors, right-facing ----------------------------------------------

   Run cycle.  One logical step is 8 of a tile's 40 units, which is exactly
   2 of its 10 art pixels, and the frame advances once per step (see
   actorSprite).  So for the feet to grip the ground rather than skate, the
   planted foot has to move exactly 2 px BACKWARD within the sprite from
   one frame to the next: it sits at columns 7-8, then 5-6, then 3-4 on the
   bottom row, i.e. at one fixed spot on the floor while the body passes
   over it.  Meanwhile the other foot swings forward and lands at 7-8 on the
   next run1.  With a one-colour figure the two legs are interchangeable, so
   three drawings make the whole six-step cycle.  spriteSheet() checks the
   2 px rule automatically. */

run1: ["..........",
       "....33....",
       "....33....",
       "...1111...",
       "..1.11.1..",
       ".3..11..3.",
       "....11....",
       "...1111...",
       "..11..1...",
       ".11....1..",
       ".1.....1..",
       ".......11."],

run2: ["..........",
       "....33....",
       "....33....",
       "...1111...",
       "...1111...",
       "...3113...",
       "....11....",
       "....111...",
       "....1111..",
       ".....1.1..",
       ".....1....",
       ".....11..."],

run3: ["..........",
       "....33....",
       "....33....",
       "...1111...",
       "..1.11.1..",
       ".3..11..3.",
       "....11....",
       "...1111...",
       "...1..11..",
       "...1...11.",
       "...1....1.",
       "...11....."],

stand: ["..........",
        "....33....",
        "....33....",
        "...1111...",
        "..1.11.1..",
        "..3.11.3..",
        "....11....",
        "...1111...",
        "...1..1...",
        "...1..1...",
        "...1..1...",
        "..11..11.."],

/* Ladder: one arm high on a rail, one leg on a rung.  The other half of the
   cycle is this grid mirrored, which gives hand-over-hand climbing. */

climb: ["..........",
        "..3.......",
        "..1.33....",
        "...1331...",
        "....11.1..",
        "...1111.3.",
        "....11....",
        "...1111...",
        "...1..1...",
        "...1..11..",
        "..11......",
        ".........."],

fall:  ["..........",
        ".3......3.",
        "..1.33.1..",
        "...1331...",
        "....11....",
        "...1111...",
        "....11....",
        "....11....",
        "...1..1...",
        "..1....1..",
        ".11....11.",
        ".........."],

/* Rope, hand over hand.  Row ROPE_ROW (2) is the rope.  The gripping hand obeys the
   same 2 px rule as a planted foot: column 7, then 5, then 3. */

hang1: ["..........",
        "..........",
        "..3....3..",
        "...1..1...",
        "....33....",
        "....33....",
        "...1111...",
        "....11....",
        "....11....",
        "....11....",
        "...1..1...",
        ".........."],

hang2: ["..........",
        "..........",
        "....33....",
        "....11....",
        "....33....",
        "....33....",
        "...1111...",
        "....11....",
        "....11....",
        "....11....",
        "....1.1...",
        ".........."],

hang3: ["..........",
        "..........",
        "...3......",
        "...1....3.",
        "....33.1..",
        "....331...",
        "...1111...",
        "....11....",
        "....11....",
        "....11....",
        "....1.1...",
        ".........."],

/* Braced, barrel angled down and forward, muzzle flash in the bottom-right
   corner - pointing into the very tile the shot destroys. */

shoot: ["..........",
        "...33.....",
        "...33.....",
        "..11114...",
        "..1111.44.",
        "...11...4.",
        "...11....5",
        "..1111..55",
        "..1..1....",
        ".1....1...",
        ".1....1...",
        ".11...11.."],

/* trapped in a hole: arms up, arms out, sunk low */

shake1: ["..........",
         ".3......3.",
         "..1.33.1..",
         "...1331...",
         "....11....",
         "...1111...",
         "...1111...",
         "..........",
         "..........",
         "..........",
         "..........",
         ".........."],

shake2: ["..........",
         "..........",
         "....33....",
         ".31.33.13.",
         "...1111...",
         "...1111...",
         "...1111...",
         "..........",
         "..........",
         "..........",
         "..........",
         ".........."],

shake3: ["..........",
         "..........",
         "..........",
         "....33....",
         "....33....",
         "..311113..",
         "...1111...",
         "..........",
         "..........",
         "..........",
         "..........",
         ".........."],

/* materializing: a flash, then a ghosted silhouette (drawn at half alpha) */

born1: ["..........",
        "..........",
        "....5.....",
        "..........",
        "....55....",
        "...5555...",
        ".5.5555.5.",
        "...5555...",
        "....55....",
        "..........",
        ".....5....",
        ".........."],

born2: ["..........",
        "....22....",
        "....22....",
        "...2222...",
        "..2.22.2..",
        "..2.22.2..",
        "....22....",
        "...2222...",
        "...2..2...",
        "...2..2...",
        "...2..2...",
        "..22..22.."]
};

/* Blast / refill masks.  "X" keeps the brick pixel, "." erases it, so the
   crumble can never drift out of sync with the brick art and the refill is
   just the same masks played backwards. */
const MASKS = [
[ "XX......XX",
  "XXX....XXX",
  "XXXXXXXXXX",
  "XXXXXXXXXX",
  "XXXXXXXXXX",
  "XXXXXXXXXX",
  "XXXXXXXXXX",
  "XXXXXXXXXX",
  "XXXXXXXXXX",
  "XXXXXXXXXX",
  "XXXXXXXXXX",
  "XXXXXXXXXX"],
[ "..........",
  "..........",
  "..........",
  "..........",
  "..........",
  "XX......XX",
  "XXX....XXX",
  "XXXXXXXXXX",
  "XXXXXXXXXX",
  "XXXXXXXXXX",
  "XXXXXXXXXX",
  "XXXXXXXXXX"],
[ "..........",
  "..........",
  "..........",
  "..........",
  "..........",
  "..........",
  "..........",
  "..........",
  "..........",
  "XX......XX",
  "XXX....XXX",
  "XXXXXXXXXX"]
];

const TRAP_SHADE = 0.8, TRAP_OPEN_SHADE = 0.5;   /* brick drawn at this alpha on black */
const PAL_TERRAIN = {
  a:"#2f6cf0", c:"#0a1838",                       // brick / trap: blue, dark mortar
  d:"#f2f4f7", e:"#a9b2bf", f:"#4c5562",          // steel: light grey slab, bevelled
  g:"#ffffff",                                    // ladder
  h:"#d6d6c8",                                    // rope
  k:"#ffe860", l:"#e0a820", m:"#8a5a00"           // gold chest
};
const PAL_RUNNER = { 1:"#ffffff", 2:"#9aa4b0", 3:"#ffffff", 4:"#c8ccd4", 5:"#fff060" };
const PAL_GUARD  = { 1:"#ff7a1a", 2:"#b04000", 3:"#ffd8b0", 4:"#c8ccd4", 5:"#ff9040" };
/* ========================================================================
   Atlas.  Each grid is decoded once into an offscreen canvas, then blitted.
   A typo in ~380 lines of hand-drawn art is easy to make and invisible at
   runtime, so validate shape and palette coverage up front and fail loudly.
   ======================================================================== */
function validateGrid(name, grid, pal) {
  if (grid.length !== AH) throw Error(name + ": " + grid.length + " rows, want " + AH);
  grid.forEach(function (row, y) {
    if (row.length !== AW)
      throw Error(name + " row " + y + ": " + row.length + " chars, want " + AW);
    for (const ch of row)
      if (ch !== "." && !(ch in pal))
        throw Error(name + " row " + y + ': char "' + ch + '" not in palette');
  });
}

function gridToCanvas(grid, pal, alpha) {
  const cv = document.createElement("canvas");
  cv.width = AW; cv.height = AH;
  const ctx = cv.getContext("2d");
  const img = ctx.createImageData(AW, AH);
  const cache = {};
  for (let y = 0; y < AH; y++) {
    for (let x = 0; x < AW; x++) {
      const ch = grid[y][x];
      if (ch === ".") continue;
      let rgb = cache[ch];
      if (!rgb) {
        const h = pal[ch];
        rgb = cache[ch] = [parseInt(h.substr(1, 2), 16),
                           parseInt(h.substr(3, 2), 16),
                           parseInt(h.substr(5, 2), 16)];
      }
      const o = (y * AW + x) * 4;
      img.data[o] = rgb[0]; img.data[o+1] = rgb[1];
      img.data[o+2] = rgb[2]; img.data[o+3] = Math.round(255 * (alpha === undefined ? 1 : alpha));
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}

function mirrored(src) {
  const cv = document.createElement("canvas");
  cv.width = AW; cv.height = AH;
  const ctx = cv.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  ctx.translate(AW, 0); ctx.scale(-1, 1);
  ctx.drawImage(src, 0, 0);
  return cv;
}

/* apply a blast mask to the brick grid */
function maskedBrick(mask) {
  return ART.brick.map(function (row, y) {
    let out = "";
    for (let x = 0; x < AW; x++) out += (mask[y][x] === "X") ? row[x] : ".";
    return out;
  });
}

const TERRAIN_KEYS = ["brick", "steel", "ladder", "rope", "gold"];
const POSE_KEYS = ["run1", "run2", "run3", "stand", "climb", "fall",
                   "hang1", "hang2", "hang3", "shoot",
                   "shake1", "shake2", "shake3", "born1", "born2"];

const SP = {};   /* sprite canvases, keyed by name */

function buildAtlas() {
  TERRAIN_KEYS.forEach(function (k) {
    validateGrid(k, ART[k], PAL_TERRAIN);
    SP[k] = gridToCanvas(ART[k], PAL_TERRAIN);
  });
  /* A trap is the brick a shade darker - between a real brick and a
     revealed trap, nearer the brick - and a revealed one darker still.  A
     not-yet-revealed hidden ladder is never drawn at all. */
  SP.trap = gridToCanvas(ART.brick, PAL_TERRAIN, TRAP_SHADE);
  SP.trapOpen = gridToCanvas(ART.brick, PAL_TERRAIN, TRAP_OPEN_SHADE);

  MASKS.forEach(function (mask, i) {
    mask.forEach(function (row, y) {
      if (row.length !== AW) throw Error("mask " + i + " row " + y + " width " + row.length);
      if (mask.length !== AH) throw Error("mask " + i + " has " + mask.length + " rows");
    });
    SP["brickMask" + i] = gridToCanvas(maskedBrick(mask), PAL_TERRAIN);
  });

  POSE_KEYS.forEach(function (k) {
    validateGrid(k, ART[k], PAL_RUNNER);
    SP["r_" + k] = gridToCanvas(ART[k], PAL_RUNNER);
    SP["r_" + k + "_L"] = mirrored(SP["r_" + k]);
    SP["g_" + k] = gridToCanvas(ART[k], PAL_GUARD);
    SP["g_" + k + "_L"] = mirrored(SP["g_" + k]);
  });
  /* ghosted materialize frame */
  SP.g_born2 = gridToCanvas(ART.born2, PAL_GUARD, 0.5);
  SP.g_born2_L = mirrored(SP.g_born2);

  /* the blaster with the muzzle flash suppressed, so it can pulse while
     firing instead of sitting there lit for the whole dig */
  const dimShoot = ART.shoot.map(function (row) { return row.replace(/5/g, "."); });
  SP.r_shootDim = gridToCanvas(dimShoot, PAL_RUNNER);
  SP.r_shootDim_L = mirrored(SP.r_shootDim);
  SP.g_shootDim = gridToCanvas(dimShoot, PAL_GUARD);
  SP.g_shootDim_L = mirrored(SP.g_shootDim);

  if (DEBUG) console.log("atlas ok: " + Object.keys(SP).length + " sprites, " +
              AW + "x" + AH + " px, " +
              (TERRAIN_KEYS.length + MASKS.length + POSE_KEYS.length) + " hand-drawn grids");
}

/* ========================================================================
   Levels.  ui.js points LEVELS at one collection's boards (448-character
   row-major strings from levels-bundle.js) before calling startLevel().
   ======================================================================== */
let LEVELS = [];

/* Hooks for ui.js.  The engine calls these and knows nothing else about the
   screens around it. */
const HOOKS = {
  ticking:        function () { return true; },  /* game screen showing?  */
  keysActive:     function () { return true; },  /* accept game input?    */
  toggleRepeat:   function () { setLatched(!latched); },
  levelStarted:   function (n) {},   /* a level was (re)built, frozen      */
  levelCleared:   function (n) {},   /* the runner reached the top         */
  collectionDone: function () {},    /* ...of the collection's last level  */
  stateChanged:   function () {},    /* ready/run/pause/... changed        */
  speedChanged:   function () {}
};

/* ========================================================================
   Game state
   ======================================================================== */
let map = [], guards = [], runner = null;
let goldLeft = 0, goldComplete = false;
let holes = [], digging = null;
let level = 0, state = "ready";
let terrainDirty = true;
let deadTimer = 0, passTimer = 0;
let moveOffset = 0, moveId = 0;
let hiddenLadders = [];
let luckCounter = 0;

const el = function (id) { return document.getElementById(id); };

function newActor(x, y) {
  return { pos: { x: x, y: y, xOffset: 0, yOffset: 0 },
           action: A_STOP, face: 1, dist: 0, anim: "stand",
           hasGold: 0, shakeTick: 0, bornTick: 0, dieTick: 0,
           falling: false, fallFrom: 0 };
}

/* A tile has two layers.  `base` is static terrain; `act` is dynamic
   occupancy and is what every collision and pathing test reads.  A brick
   that has been blasted keeps base = BRICK while act = EMPTY - that is
   exactly how the hole stays walkable and how refill knows what to put
   back.  Leaving a tile restores act from base, except that a blasted
   brick, an unrevealed hidden ladder, and gold all restore to EMPTY. */
function leaveTile(x, y) {
  const c = map[x][y];
  let t = c.base;
  if (t === BRICK || t === GOLD) t = EMPTY;
  c.act = t;
}

function guardAt(x, y) {
  for (const g of guards)
    if (g.pos.x === x && g.pos.y === y && g.action !== A_REBORN) return g;
  return null;
}

function buildLevel(n) {
  const s = LEVELS[n];
  map = []; guards = []; runner = null; holes = []; digging = null;
  goldLeft = 0; goldComplete = false; moveOffset = 0; moveId = 0;
  hiddenLadders = [];
  /* The original only zeroes its counter when a new game starts, so it drifts
     across levels and restarts.  We zero it per level instead, which makes a
     level replay identically every time - the same board and the same inputs
     always give the same guards. */
  luckCounter = 0;
  for (let x = 0; x < TW; x++) {
    map[x] = [];
    for (let y = 0; y < TH; y++) map[x][y] = { base: EMPTY, act: EMPTY, trapSeen: false };
  }
  /* Bottom-to-top, right-to-left.  The original unpacks a level from (27,15)
     back to (0,0) (CODE 1 @0x2c0e / @0x2c2a) and registers each guard as it
     meets it, so its guard list is in reverse reading order - and that list
     order is the round-robin turn order, which decides who moves first when a
     tick hands out fewer steps than there are guards.  It also decides which
     five survive the cap on an over-populated level. */
  for (let y = TH - 1; y >= 0; y--) {
    for (let x = TW - 1; x >= 0; x--) {
      const t = CHAR2TILE[s[y * TW + x]];
      const c = map[x][y];
      switch (t) {
        case GOLD:    c.base = GOLD;    c.act = EMPTY; goldLeft++; break;
        /* A hidden ladder is not put on the board at all - the original
           lifts it out into a side list and leaves the cell genuinely bare
           (CODE 1 @0x2c5c), which is why a buried guard can come back on one
           and why one gives a charging guard no footing.  The original's list
           holds 45; the most any level in either set needs is 44. */
        case HLADDER: c.base = EMPTY; c.act = EMPTY; hiddenLadders.push([x, y]); break;
        case GUARD:
          c.base = EMPTY;
          if (guards.length < 5) { c.act = GUARD; guards.push(newActor(x, y)); }
          else c.act = EMPTY;
          break;
        case RUNNER:
          c.base = EMPTY;
          if (!runner) { c.act = RUNNER; runner = newActor(x, y); } else c.act = EMPTY;
          break;
        default: c.base = t; c.act = t;
      }
    }
  }
  if (goldLeft === 0) revealLadders();
  terrainDirty = true;
}

function revealLadders() {
  for (const [x, y] of hiddenLadders) {
    const c = map[x][y];
    c.base = LADDER;
    if (c.act === EMPTY) c.act = LADDER;
  }
  goldComplete = true;
  terrainDirty = true;
}

function decGold() {
  if (goldLeft > 0) goldLeft--;
  if (goldLeft === 0 && !goldComplete) { revealLadders(); sfx("reveal"); }
}

/* ========================================================================
   Movement primitives.  Crossing rule: when the offset passes the tile
   half-width, hand over to the next tile and fold the offset back.
   ======================================================================== */
/* Step a perpendicular offset one notch toward the middle of the tile.  The
   original does this on every move that actually happens - a vertical move
   pulls the horizontal offset in and vice versa (CODE 1 @0x5fcc, @0x5fec) -
   and never on a move that was blocked. */
function towardZero(v, step) {
  if (v > 0) return Math.max(0, v - step);
  if (v < 0) return Math.min(0, v + step);
  return 0;
}

/* True when the actor has reached, or gone past, the middle of its tile in
   the direction it is heading - the only moment the original consults the
   tile ahead. */
function atCentreFor(p, action) {
  if (action === A_LEFT)  return p.xOffset <= 0;
  if (action === A_RIGHT) return p.xOffset >= 0;
  if (action === A_UP)    return p.yOffset <= 0;
  return p.yOffset >= 0;                 /* A_DOWN and A_FALL */
}

/* ========================================================================
   Runner
   ======================================================================== */
let keyAction = A_STOP, pendingShoot = 0;

function moveRunner() {
  const p = runner.pos;
  const cur = map[p.x][p.y].base;
  let falling;

  /* Fall state is decided before input is even looked at, and while falling
     there is no air control at all. */
  if (cur === LADDER || (cur === ROPE && p.yOffset === 0)) falling = false;
  else if (p.yOffset < 0) falling = true;
  else if (p.y < TH - 1) {
    const nb = map[p.x][p.y + 1].act;
    /* note what does NOT hold you up: rope, trap and gold below all drop you */
    falling = !(nb === BRICK || nb === LADDER || nb === STEEL || nb === GUARD);
  } else falling = false;

  /* Sound the fall once, on the transition into it, and thud on landing if
     the drop was more than half a tile.  Guards are deliberately silent here:
     with up to five of them stepping off ledges it would be constant chatter. */
  if (falling) {
    if (!runner.falling) {
      runner.falling = true;
      runner.fallFrom = p.y * LH + p.yOffset;
      fallStart();
    }
    pendingShoot = 0;
    runnerStep(A_FALL, false);
    return;
  }
  if (runner.falling) {
    runner.falling = false;
    fallStop();
    if ((p.y * LH + p.yOffset) - runner.fallFrom > H2) sfx("land");
  }

  if (pendingShoot) { const d = pendingShoot; pendingShoot = 0; tryShoot(d); return; }

  if (keyAction === A_UP || keyAction === A_DOWN) {
    const steer = ladderSteer(keyAction);
    if (steer) { runnerStep(steer, false); return; }
  }

  if (keyAction === A_LEFT || keyAction === A_RIGHT ||
      keyAction === A_UP || keyAction === A_DOWN) {
    runnerStep(keyAction, false);
  } else {
    runner.dist = 0;
    runner.anim = (map[p.x][p.y].base === ROPE && p.yOffset === 0) ? "hang" : "stand";
    afterRunnerStep();
  }
}

/* Forgiving ladder grab - a departure from the original, which only climbs
   from the runner's own column.  Here, if the runner overlaps a ladder at
   all, up or down takes it: when its own column has no ladder for that
   direction but the column it is leaning into does, it first walks the
   (at most two) steps across, and the ordinary climb takes over from there,
   centring it on the ladder as it goes.  The runner's own tile is always the
   one it overlaps more (its offset never exceeds 16 of a tile's 40 units),
   so "the ladder overlapped more" is simply: own column first.  Everything
   goes through runnerStep, so occupancy, walls and gold behave as ever. */
function ladderFor(action, col) {
  const p = runner.pos, y = p.y;
  if (map[col][y].base === LADDER) return true;
  if (y >= TH - 1) return false;
  if (action === A_UP) return map[col][y + 1].base === LADDER && p.yOffset > 0;
  return map[col][y + 1].act === LADDER;
}

function ladderSteer(action) {
  const p = runner.pos;
  if (p.xOffset === 0 || ladderFor(action, p.x)) return null;
  const nx = p.x + (p.xOffset > 0 ? 1 : -1);
  if (nx < 0 || nx >= TW || !ladderFor(action, nx)) return null;
  return p.xOffset > 0 ? A_RIGHT : A_LEFT;
}

function runnerStep(action, blocked) {
  const p = runner.pos;

  /* Pressing down turns into a fall unless a ladder or a guard is directly
     beneath.  This is what drops you off a rope and off the end of a floor. */
  if (action === A_DOWN && p.y < TH - 1) {
    const nb = map[p.x][p.y + 1].act;
    if (nb !== LADDER && nb !== GUARD) action = A_FALL;
  }

  /* Off a ladder there is exactly one way up: out of the tile that sits on a
     ladder's top, and only while still above that tile's middle.  The original
     allows that step and refuses it at the middle (CODE 1 @0x4f92), so the
     runner walks its last sub-steps and comes to rest dead centre in the tile
     above the ladder - which is the position the level exit tests for.  Note
     this is a move, not a block: blocking here would strand the runner a
     sub-step or two high and make the top of every such ladder a dead end. */
  if (action === A_UP) {
    const onLadder = map[p.x][p.y].base === LADDER;
    const ladderBelow = p.y < TH - 1 && map[p.x][p.y + 1].base === LADDER;
    if (!onLadder && !(ladderBelow && p.yOffset > 0)) {
      runner.dist = 0; runner.anim = "stand"; return afterRunnerStep();
    }
  }

  /* The way ahead is only consulted once the actor has reached the middle of
     its tile, and a blocked actor then changes nothing at all - it does not
     edge back toward the centre.  Those two rules together are why everything
     comes to rest exactly centred against a wall or on a floor, with no
     re-centring code anywhere, and they are what stops an actor briefly
     blocked by a moving guard from sliding backwards.  Every direction in the
     original is gated this way (CODE 1 @0x59b6, @0x5a68, @0x5b56, @0x5c4e for
     guards, @0x4e0e and friends for the runner). */
  if (!blocked && atCentreFor(p, action)) {
    if (action === A_LEFT || action === A_RIGHT) {
      const nx = p.x + (action === A_LEFT ? -1 : 1);
      if (nx < 0 || nx >= TW) blocked = true;
      else {
        const t = map[nx][p.y].act;
        if (t === BRICK || t === STEEL || t === TRAP) blocked = true;
      }
    } else if (action === A_UP) {
      if (p.y <= 0) blocked = true;
      else {
        const t = map[p.x][p.y - 1].act;
        if (t === BRICK || t === STEEL || t === TRAP) blocked = true;
      }
    } else {
      if (p.y >= TH - 1) blocked = true;
      else {
        const t = map[p.x][p.y + 1].act;
        if (t === BRICK || t === STEEL) blocked = true;
      }
    }
  }

  const onRope = map[p.x][p.y].base === ROPE;

  switch (action) {
    case A_LEFT:
    case A_RIGHT: {
      const d = action === A_LEFT ? -1 : 1;
      runner.face = d;
      if (!blocked) {
        p.xOffset += d * XMOVE;
        runner.dist += XMOVE;
        if (d < 0 && p.xOffset < -W2) { leaveTile(p.x, p.y); p.x--; p.xOffset += LW; map[p.x][p.y].act = RUNNER; }
        else if (d > 0 && p.xOffset > W2) { leaveTile(p.x, p.y); p.x++; p.xOffset -= LW; map[p.x][p.y].act = RUNNER; }
        p.yOffset = towardZero(p.yOffset, YMOVE);
      }
      runner.anim = (map[p.x][p.y].base === ROPE) ? "hang" : "run";
      break;
    }
    case A_UP: {
      if (!blocked) {
        p.yOffset -= YMOVE;
        runner.dist += YMOVE;
        if (p.yOffset < -H2) { leaveTile(p.x, p.y); p.y--; p.yOffset += LH; map[p.x][p.y].act = RUNNER; }
        p.xOffset = towardZero(p.xOffset, XMOVE);
      }
      runner.anim = "climb";
      break;
    }
    default: {   /* A_DOWN and A_FALL */
      if (!blocked) {
        p.yOffset += YMOVE;
        runner.dist += YMOVE;
        if (p.yOffset > H2) { leaveTile(p.x, p.y); p.y++; p.yOffset -= LH; map[p.x][p.y].act = RUNNER; }
        p.xOffset = towardZero(p.xOffset, XMOVE);
      }
      /* No explicit rope catch: the fall rule already treats a rope as solid
         at the tile centre, so a fall through one stops there by itself. */
      runner.anim = action === A_FALL ? "fall"
                  : onRope ? "hang" : "climb";
      break;
    }
  }
  afterRunnerStep();
}

function afterRunnerStep() {
  const p = runner.pos, c = map[p.x][p.y];

  if (c.base === TRAP && !c.trapSeen) { c.trapSeen = true; terrainDirty = true; }

  if (c.base === GOLD && inPickupWindow(p)) {
    c.base = EMPTY; terrainDirty = true;
    sfx("gold"); decGold();
  }
}

/* Dead centre, and only dead centre.  The original gates gold pickup on both
   sub-tile offsets being exactly 2 of 5 - the tile's middle step (CODE 1
   @0x635c) - which our signed offsets write as zero.  Because a step is
   always a whole 8 units out of 40, an actor crossing a tile always lands on
   the centre exactly once, so nothing can be skipped over. */
function inPickupWindow(p) {
  return p.xOffset === 0 && p.yOffset === 0;
}

/* Lethality is pure tile occupancy, and it is one-directional: in the whole
   of the original there are exactly five places that set the death flag, and
   all five are in guard movement, at the moment a guard finishes crossing
   into a tile whose occupancy reads RUNNER.  Walking into a guard yourself
   does not kill you - the runner's own movement code has no death test at
   all.  (The other two ways to die are a hole closing on you and the Abort
   Man menu item.)
   This is what makes a guard crossing a tile boundary lethal at up to 0.8 of
   a tile of centre separation, and it is why the earlier symmetric 12x14
   proximity box - about 0.3 of a tile, and lethal on the runner's own step -
   made tight corridors behave differently from the original. */
function guardEnteredRunner(g) {
  if (g.action === A_REBORN) return;
  if (g.pos.x === runner.pos.x && g.pos.y === runner.pos.y) killRunner();
}

function killRunner() {
  if (state !== "run") return;
  fallStop();
  state = "dead";
  deadTimer = DIE_TICKS;
  runner.anim = "die";
  runner.dieTick = 0;
  sfx("dead");
}

/* ========================================================================
   Shooting a block.  The target is the tile diagonally below-forward; the
   tile directly forward is where the debris goes and must be clear.
   ======================================================================== */
function tryShoot(dir) {
  const p = runner.pos;
  runner.face = dir;
  runner.anim = "shoot";
  runner.dist = 0;
  const tx = p.x + dir, ty = p.y + 1;
  if (ty > TH - 1 || tx < 0 || tx >= TW) return afterRunnerStep();
  if (map[tx][ty].act !== BRICK) return afterRunnerStep();
  /* Terrain in the way still refuses the shot - the debris has to go
     somewhere - but a guard standing there does not.  The original refused,
     which meant the one moment you most want to fire was the moment the key
     stopped working; now the floor goes out from under him instead. */
  const debris = map[tx][p.y];
  if (debris.act !== EMPTY && debris.act !== GUARD) return afterRunnerStep();
  if (debris.base === GOLD) return afterRunnerStep();
  p.xOffset = 0; p.yOffset = 0;
  /* frame 1, not 0: the tick that starts the dig is itself the first of them */
  digging = { x: tx, y: ty, tick: 1, dir: dir };
  /* The floor gives way at once, while the brick is still visibly crumbling.
     A guard that steps into the debris tile now finds nothing underfoot and
     drops in, because a guard weighs up gravity before it weighs up chasing
     you - so firing in time is what saves you, and being slow to fire is what
     kills you.  Winding the clock back by the dig length leaves the hole open
     for its full HOLE_TICKS after the crumble finishes, on top of the dig
     itself, so a hole is never open for less time than before. */
  openHole(tx, ty, -DIG_TICKS);
  sfx("shoot");
}

/* Nothing left to decide: the hole already exists, so this is just the brace
   the runner holds while the brick comes apart. */
function processDig() {
  const d = digging;
  runner.anim = "shoot";
  runner.face = d.dir;
  d.tick++;
  terrainDirty = true;
  if (d.tick >= DIG_TICKS) digging = null;
}

function openHole(x, y, t0) {
  map[x][y].act = EMPTY;
  holes.push({ x: x, y: y, t: t0 || 0 });
  terrainDirty = true;
}

function processHoles() {
  for (let i = holes.length - 1; i >= 0; i--) {
    const h = holes[i];
    h.t++;
    if (h.t >= HOLE_TICKS - HOLE_WARN) terrainDirty = true;   /* refill art */
    if (h.t >= HOLE_TICKS) {
      const c = map[h.x][h.y];
      if (c.act === RUNNER) killRunner();
      else if (c.act === GUARD) {
        const g = guardAt(h.x, h.y);
        if (g) {
          if (g.hasGold > 0) { g.hasGold = 0; decGold(); }   /* carried gold is destroyed */
          guardReborn(g);
        }
      }
      c.act = BRICK;
      holes.splice(i, 1);
      terrainDirty = true;
    }
  }
}

/* ========================================================================
   Guards.  Slowness is how many guards get a full-size step each tick, not
   smaller steps: a phase counter cycles 0,1,2 and the row for the current
   guard count says how many steps to hand out that tick, round-robin.  The
   original stores the same thing as a bit pattern and counts set bits
   (CODE 1 @0x1eb6, dispatched at @0x5982); these are those numbers.
   Row 1 gives a lone guard 2/3 of the runner's speed, not 1/2 - that is the
   original's value, and it is the one number here that differs from
   LodeRunner_TotalRecall, which retuned it.
   The original also adds a difficulty tier to the row index, but that tier
   only advances once you wrap past the last level of the set, so on a first
   pass through a set it is always zero.
   ======================================================================== */
const movePolicy = [
  [0, 0, 0],
  [0, 1, 1],   /* 2/3 */
  [1, 1, 1],   /* 1/2 */
  [1, 2, 1],   /* 4/9 */
  [1, 2, 2],   /* 5/12 */
  [2, 2, 2]    /* 2/5 */
];

function moveGuards() {
  if (!guards.length) return;
  moveOffset = (moveOffset + 1) % 3;
  let moves = movePolicy[Math.min(guards.length, movePolicy.length - 1)][moveOffset];
  while (moves-- > 0) {
    /* Pick, then advance.  The original's cursor is 1-based and it increments
       before use, wrapping back to 1 rather than 0 (CODE 1 @0x5d6e), so the
       first guard to move is the first in the list - which is the opposite of
       advancing before picking from a 0-based array. */
    const g = guards[moveId];
    moveId = (moveId + 1) % guards.length;
    /* A materialising guard still burns its turn, and so does a trapped one -
       which is the whole reason a guard's time in a hole stretches out as the
       guard count rises: the countdown ticks once per turn, not once per
       frame. */
    if (g.action === A_REBORN) continue;
    /* Keyed on the countdown, not on the action: the countdown is the state,
       exactly as in the original, and it has to keep ticking through the
       climb-out or the guard never gets free. */
    if (g.shakeTick > 0) { shakeStep(g); continue; }
    guardStep(g, bestMove(g));
    if (state !== "run") return;
  }
}

/* One turn for a guard sitting in a hole.  Three phases, all counted in
   turns: sit still, wobble from side to side on the original's own 6-entry
   offset table, then climb out.  Climbing is done by the ordinary mover,
   because bestMove answers A_UP for free while the countdown runs. */
function shakeStep(g) {
  g.shakeTick--;
  if (g.shakeTick > SHAKE_WOBBLE) { g.anim = "shake"; return; }
  if (g.shakeTick > SHAKE_CLIMB) {
    g.anim = "shake";
    g.pos.xOffset = WOBBLE[g.shakeTick - SHAKE_CLIMB - 1];
    return;
  }
  g.anim = "climb";
  guardStep(g, bestMove(g));
}

function bestMove(g) {
  const p = g.pos, rp = runner.pos;

  /* Trapped in a blasted brick with the countdown still running: climb
     straight out.  No ladder needed, and gravity stays suspended until the
     countdown expires, which is what stops the guard dropping back in.  The
     original needs no state for this beyond the countdown itself - it just
     asks whether it is standing in a brick (CODE 1 @0x621c). */
  if (g.shakeTick > 0) {
    if (map[p.x][p.y].base === BRICK) return A_UP;
  } else {
    const cur = map[p.x][p.y].base;
    if (cur === LADDER || (cur === ROPE && p.yOffset === 0)) { /* supported */ }
    else if (p.yOffset < 0) return A_FALL;
    else if (p.y < TH - 1) {
      const nb = map[p.x][p.y + 1].act;
      /* the runner does not hold a guard up - guards fall right through you */
      if (nb === EMPTY || nb === RUNNER) return A_FALL;
      if (!(nb === BRICK || nb === STEEL || nb === GUARD || nb === LADDER)) return A_FALL;
    }
  }

  /* Same-floor charge, deliberately ignoring walls: a guard will happily run
     into a brick and stall.  That is authentic, not a bug.  The probe needs a
     hold at the guard's own row, or the bottom of the board, or terrain
     underfoot - and "terrain underfoot" is everything except open air and a
     false brick, tested on the static layer, so a guard standing below does
     not count and an unrevealed hidden ladder does not either
     (CODE 1 @0x624c).  The original charges whether or not the runner is
     falling. */
  if (p.y === rp.y) {
    let x = p.x;
    while (x !== rp.x) {
      const cur = map[x][p.y].base;
      const nb = (p.y < TH - 1) ? map[x][p.y + 1].base : STEEL;
      if (cur === LADDER || cur === ROPE || p.y >= TH - 1 ||
          (nb !== EMPTY && nb !== TRAP))
        x += (x < rp.x) ? 1 : -1;
      else break;
    }
    if (x === rp.x) {
      if (p.x < rp.x) return A_RIGHT;
      if (p.x > rp.x) return A_LEFT;
      return p.xOffset < rp.xOffset ? A_RIGHT : A_LEFT;
    }
  }
  return scanFloor(g);
}

/* The scan: find how far the current floor runs, then score every vertical
   route off it.  The rating constants encode the whole preference order --
   reach the runner's row (nearest column wins) > end up above > end up
   below -- and evaluation order breaks ties. */
function scanFloor(g) {
  const startX = g.pos.x, y = g.pos.y, rY = runner.pos.y;
  let best = 255, bestPath = A_STOP;

  function supported(x) {
    const t = map[x][y].act;
    if (t === BRICK || t === STEEL) return -1;                 /* wall: stop before it */
    if (t === LADDER || t === ROPE || y >= TH - 1) return 1;
    const nb = map[x][y + 1].base;
    if (nb === BRICK || nb === STEEL || nb === LADDER) return 1;
    return 0;                                                  /* one past the edge */
  }

  let x = startX;
  while (x > 0) { const s = supported(x - 1); if (s < 0) break; x--; if (s === 0) break; }
  const leftEnd = x;
  x = startX;
  while (x < TW - 1) { const s = supported(x + 1); if (s < 0) break; x++; if (s === 0) break; }
  const rightEnd = x;

  function rate(endY, col, path) {
    let r;
    if (endY === rY) r = Math.abs(startX - col);
    else if (endY > rY) r = endY - rY + 200;
    else r = rY - endY + 100;
    if (r < best) { best = r; bestPath = path; }
  }

  function scanDown(col, path) {
    let yy = y;
    while (yy < TH - 1) {
      const nb = map[col][yy + 1].base;
      if (nb === BRICK || nb === STEEL) break;
      const cur = map[col][yy].base;
      if (cur !== EMPTY) {
        if (col > 0) {
          const t = map[col - 1][yy + 1].base;
          if (t === BRICK || t === LADDER || t === STEEL || map[col - 1][yy].base === ROPE)
            if (yy >= rY) break;
        }
        if (col < TW - 1) {
          const t = map[col + 1][yy + 1].base;
          if (t === BRICK || t === LADDER || t === STEEL || map[col + 1][yy].base === ROPE)
            if (yy >= rY) break;
        }
      }
      yy++;
    }
    rate(yy, col, path);
  }

  function scanUp(col, path) {
    let yy = y;
    while (yy > 0 && map[col][yy].base === LADDER) {
      if (col > 0) {
        const t = map[col - 1][yy].base;
        if (t === LADDER || t === ROPE ||
            (yy < TH - 1 && (map[col - 1][yy + 1].base === BRICK || map[col - 1][yy + 1].base === STEEL)))
          if (yy <= rY) break;
      }
      if (col < TW - 1) {
        const t = map[col + 1][yy].base;
        if (t === LADDER || t === ROPE ||
            (yy < TH - 1 && (map[col + 1][yy + 1].base === BRICK || map[col + 1][yy + 1].base === STEEL)))
          if (yy <= rY) break;
      }
      yy--;
    }
    rate(yy, col, path);
  }

  /* own column first so it wins ties, then left end inward, then right end.
     Climbing is not even considered from the top row - the original tests the
     row against zero before every up-scan (CODE 1 @0x606a, @0x6110, @0x61ba),
     and without that a guard already on row 0 rates "stay on row 0" as
     reaching the runner's row and dithers instead of coming down. */
  let nb;
  if (y < TH - 1 && (nb = map[startX][y + 1].base) !== BRICK && nb !== STEEL) scanDown(startX, A_DOWN);
  if (y > 0 && map[startX][y].base === LADDER) scanUp(startX, A_UP);

  let curPath = A_LEFT;
  x = leftEnd;
  for (;;) {
    if (x === startX) {
      if (curPath === A_LEFT && rightEnd !== startX) { curPath = A_RIGHT; x = rightEnd; }
      else break;
    }
    if (y < TH - 1 && (nb = map[x][y + 1].base) !== BRICK && nb !== STEEL) scanDown(x, curPath);
    if (y > 0 && map[x][y].base === LADDER) scanUp(x, curPath);
    x += (curPath === A_LEFT) ? 1 : -1;
  }
  return bestPath;
}

function guardStep(g, action) {
  const p = g.pos;
  let blocked = false;

  if (action === A_STOP) { g.dist = 0; g.anim = "stand"; return; }

  if (action === A_DOWN && p.y < TH - 1) {
    const nb = map[p.x][p.y + 1].act;
    if (nb !== LADDER && nb !== GUARD) action = A_FALL;
  }

  if (action === A_LEFT || action === A_RIGHT) g.face = action === A_LEFT ? -1 : 1;

  /* Same centre-gated rule as the runner; see runnerStep. */
  if (atCentreFor(p, action)) {
    if (action === A_LEFT || action === A_RIGHT) {
      const nx = p.x + (action === A_LEFT ? -1 : 1);
      if (nx < 0 || nx >= TW) blocked = true;
      else {
        const c = map[nx][p.y];
        /* trap is tested on `base`, not `act`: otherwise, while the runner is
           hiding inside a false brick, act reads RUNNER and guards walk in */
        if (c.act === BRICK || c.act === STEEL || c.act === GUARD || c.base === TRAP) blocked = true;
      }
    } else if (action === A_UP) {
      if (p.y <= 0) blocked = true;
      else {
        const c = map[p.x][p.y - 1];
        if (c.act === BRICK || c.act === STEEL || c.act === TRAP || c.act === GUARD) blocked = true;
      }
    } else {
      if (p.y >= TH - 1) blocked = true;
      else {
        const c = map[p.x][p.y + 1];
        if (c.act === BRICK || c.act === STEEL || c.act === GUARD) blocked = true;
      }
    }
  }

  let crossed = false;
  switch (action) {
    case A_LEFT:
    case A_RIGHT: {
      const d = action === A_LEFT ? -1 : 1;
      if (!blocked) {
        p.xOffset += d * XMOVE;
        g.dist += XMOVE;
        if (d < 0 && p.xOffset < -W2) { leaveTile(p.x, p.y); p.x--; p.xOffset += LW; crossed = true; }
        else if (d > 0 && p.xOffset > W2) { leaveTile(p.x, p.y); p.x++; p.xOffset -= LW; crossed = true; }
        p.yOffset = towardZero(p.yOffset, YMOVE);
      }
      g.anim = (map[p.x][p.y].base === ROPE) ? "hang" : "run";
      break;
    }
    case A_UP: {
      if (!blocked) {
        p.yOffset -= YMOVE;
        g.dist += YMOVE;
        if (p.yOffset < -H2) { leaveTile(p.x, p.y); p.y--; p.yOffset += LH; crossed = true; }
        p.xOffset = towardZero(p.xOffset, XMOVE);
      }
      g.anim = "climb";
      break;
    }
    default: {
      if (!blocked) {
        p.yOffset += YMOVE;
        g.dist += YMOVE;
        if (p.yOffset > H2) { leaveTile(p.x, p.y); p.y++; p.yOffset -= LH; crossed = true; }
        p.xOffset = towardZero(p.xOffset, XMOVE);
      }
      g.anim = action === A_FALL ? "fall" : "climb";
      break;
    }
  }

  g.action = action;
  map[p.x][p.y].act = GUARD;

  if (crossed) guardCross(g);

  /* Dropped into a blasted hole.  The original arms the countdown when the
     guard reaches the middle sub-tile step of the hole, not on entering it
     (CODE 1 @0x5e96), which is why the guard visibly settles before it starts
     struggling. */
  if (action === A_FALL && map[p.x][p.y].base === BRICK && p.yOffset === 0) {
    g.action = A_IN_HOLE;
    g.anim = "shake";
    g.shakeTick = SHAKE_MOVES;
    sfx("trap");
    if (g.hasGold > 0) {
      /* drop it on the tile above the hole if that tile is free, else it is
         destroyed - which can itself finish the level's gold and reveal the
         hidden ladders */
      if (p.y > 0 && map[p.x][p.y - 1].base === EMPTY && map[p.x][p.y - 1].act === EMPTY) {
        map[p.x][p.y - 1].base = GOLD;
        terrainDirty = true;
      } else decGold();
      g.hasGold = 0;
    }
    return;
  }

  guardGold(g);
  guardEnteredRunner(g);
}

function guardGold(g) {
  const p = g.pos, c = map[p.x][p.y];
  if (g.hasGold === 0 && c.base === GOLD && inPickupWindow(p)) {
    c.base = EMPTY;
    terrainDirty = true;
    /* removed from the map but NOT counted as collected - it is still in play.
       The original takes the hold length straight off the shared counter
       (CODE 1 @0x6398, one's-complemented), giving 1..28 crossings. */
    g.hasGold = luck() + 1;                            /* 1..28 crossings */
  }
}

/* The hold counts down one per tile crossed.  On reaching zero the guard
   drops the gold wherever it happens to be standing, provided that tile's
   terrain is bare - there is no requirement for anything solid underfoot,
   and no cooldown afterwards (CODE 1 @0x6322).  If the tile is not bare the
   count stays at one and it tries again next crossing. */
function guardCross(g) {
  const p = g.pos, c = map[p.x][p.y];
  if (g.hasGold > 1) g.hasGold--;
  else if (g.hasGold === 1) {
    if (c.base === EMPTY) {
      c.base = GOLD;
      terrainDirty = true;
      g.hasGold = 0;
    }
  }
}

/* The original has no random number generator.  Everything that looks random
   - which column a buried guard comes back in, how long a guard carries gold
   - is read off one byte that advances by one every single tick and wraps at
   28 (CODE 1 @0x5604).  Reproducing that exactly matters, because the
   respawn search consumes it as it scans, so the counter and the board
   geometry together decide where guards reappear. */
function luck() { return luckCounter; }
function spendLuck() { luckCounter = (luckCounter + 1) % TW; }

/* Start at row 1 - never row 0 - and take the counter as a column.  Accept
   the first cell whose terrain is bare; ladders, ropes, gold, false bricks
   and open holes are all refused.  Every refusal spends the counter, and when
   it wraps the search drops to the next row down (CODE 1 @0x5730). */
function guardReborn(g) {
  leaveTile(g.pos.x, g.pos.y);
  let by = 1, bx = luck();
  for (let guard = 0; guard < TW * TH; guard++) {
    if (by >= TH) { by = 1; break; }
    if (map[bx][by].base === EMPTY) break;
    spendLuck();
    bx = luck();
    if (bx === 0) by++;
  }
  if (by >= TH) { by = 1; bx = luck(); }
  g.pos = { x: bx, y: by, xOffset: 0, yOffset: 0 };
  g.action = A_REBORN;
  g.anim = "born";
  g.bornTick = 0;
  g.hasGold = 0;
  g.shakeTick = 0;
  g.dist = 0;
  map[bx][by].act = GUARD;
  sfx("born");
}

function processBorn() {
  for (const g of guards) {
    if (g.action !== A_REBORN) continue;
    g.anim = "born";
    /* No death check here: materialising on top of the runner is survivable
       in the original, which only kills on a guard's own completed move. */
    if (++g.bornTick >= BORN_TICKS) {
      g.action = A_FALL;
      g.anim = "fall";
    }
  }
}

/* ========================================================================
   Rendering
   ======================================================================== */
let cv, ctx, terrainCv, terrainCtx;
let PX = 1;         /* device px per art pixel, fractional */

/* Which crumble mask to show `elapsed` into a window of `span` ticks: 0 for
   the least eroded, MASKS.length-1 for the most, spread evenly and clamped. */
function maskStage(elapsed, span) {
  const i = Math.floor(elapsed * MASKS.length / span);
  return Math.max(0, Math.min(MASKS.length - 1, i));
}

function tileSprite(x, y) {
  const c = map[x][y];
  switch (c.base) {
    case BRICK: {
      /* The crumble runs the masks forward across the whole dig and the refill
         runs the same masks backward across the warning, so the two read as one
         animation played either way.  Both derive the stage from MASKS.length,
         so adding a mask or retiming the dig needs no arithmetic here. */
      if (digging && digging.x === x && digging.y === y)
        return SP["brickMask" + maskStage(digging.tick - 1, DIG_TICKS)];
      for (const h of holes) {
        if (h.x !== x || h.y !== y) continue;
        const left = HOLE_TICKS - h.t;
        if (left > HOLE_WARN) return null;                    /* wide open */
        return SP["brickMask" + maskStage(left - 1, HOLE_WARN)];
      }
      return SP.brick;
    }
    case STEEL:   return SP.steel;
    case LADDER:  return SP.ladder;
    case ROPE:    return SP.rope;
    case GOLD:    return SP.gold;
    case TRAP:    return c.trapSeen ? SP.trapOpen : SP.trap;
    default:      return null;
  }
}

/* Round BOTH edges of the destination rect and take the difference - never
   round the origin and add a fractional width.  At a fractional scale the
   latter leaves 1px background gaps between terrain tiles; this way tile n's
   right edge is exactly tile n+1's left edge, so brickwork stays seamless at
   any zoom.  Smoothing stays off, so art pixels are nearest-neighbour and
   vary by at most one device pixel in width. */
function blit(c, sprite, lx, ly) {
  if (!sprite) return;
  const tx = lx / LW, ty = ly / LH;
  const x0 = Math.round(tx * AW * PX), x1 = Math.round((tx + 1) * AW * PX);
  const y0 = Math.round(ty * AH * PX), y1 = Math.round((ty + 1) * AH * PX);
  c.drawImage(sprite, 0, 0, AW, AH, x0, y0, x1 - x0, y1 - y0);
}

function drawTerrain() {
  terrainCtx.clearRect(0, 0, terrainCv.width, terrainCv.height);
  for (let x = 0; x < TW; x++)
    for (let y = 0; y < TH; y++)
      blit(terrainCtx, tileSprite(x, y), x * LW, y * LH);
  terrainDirty = false;
}

const RUN_CYCLE  = ["run1", "run2", "run3"];
const HANG_CYCLE = ["hang1", "hang2", "hang3"];
const SHAKE_CYCLE = ["shake1", "shake2", "shake3", "shake2"];

/* Frame choice is a function of distance actually travelled, never of
   elapsed time, which is what stops the legs from skating at any speed
   setting and for guards (who move less often, not in smaller steps), and
   freezes an actor mid-stride the moment it is blocked.

   Running and rope-swinging advance exactly one frame per step.  A step is
   2 art pixels, and the art moves the planted foot (or gripping hand) back
   by exactly 2 pixels per frame, so it holds still against the floor (or
   rope) while the body passes over it.

   Climbing swaps hands every two steps (4.8 art pixels), as close to the
   4-pixel spacing of the rungs as the 2.4-pixel vertical step allows. */
function stepFrame(a, perFrame, n) {
  return Math.floor(a.dist / perFrame) % n;
}

function actorSprite(a, isGuard) {
  const pre = isGuard ? "g_" : "r_";
  const flip = a.face < 0 ? "_L" : "";
  switch (a.anim) {
    case "run":   return SP[pre + RUN_CYCLE[stepFrame(a, XMOVE, 3)] + flip];
    case "hang":  return SP[pre + HANG_CYCLE[stepFrame(a, XMOVE, 3)] + flip];
    case "climb": return SP[pre + "climb" + (stepFrame(a, 2 * YMOVE, 2) ? "_L" : "")];
    case "fall":  return SP[pre + "fall" + flip];
    case "shoot": {
      /* One flash per crumble stage rather than per tick: at this tick rate an
         every-other-tick strobe is a buzz, and pulsing with the damage ties the
         muzzle to the brick coming apart. */
      const span = DIG_TICKS / MASKS.length;
      const lit = digging && digging.tick <= DIG_TICKS
                  && ((digging.tick - 1) % span) < span / 2;
      return SP[pre + (lit ? "shoot" : "shootDim") + flip];
    }
    case "shake": return SP[pre + SHAKE_CYCLE[Math.floor(a.shakeTick / 4) % 4]];
    case "die": {
      /* the shake frames in order: arms up, arms flung out, then sunk low -
         so death reads as being dragged under */
      const t = a.dieTick;
      if (t < 8)  return SP[pre + "shake1"];
      if (t < 16) return SP[pre + "shake2"];
      if (t < 24) return SP[pre + "shake3"];
      return null;                     /* gone for the last few ticks */
    }
    case "born":  return SP[pre + (a.bornTick < BORN_TICKS / 2 ? "born1" : "born2")];
    default:      return SP[pre + "stand" + flip];
  }
}

function draw() {
  /* The writeup calls layout() when it lands, which can be before the levels
     have arrived and built a map - so there is a window where there is a
     canvas but nothing to put on it. */
  if (!ctx || !map.length) return;
  if (terrainDirty) drawTerrain();
  ctx.clearRect(0, 0, cv.width, cv.height);
  ctx.drawImage(terrainCv, 0, 0);

  for (const g of guards) {
    const lx = g.pos.x * LW + g.pos.xOffset, ly = g.pos.y * LH + g.pos.yOffset;
    blit(ctx, actorSprite(g, true), lx, ly);
    if (g.hasGold > 0) {
      ctx.fillStyle = "#ffe860";
      const d = Math.max(2, Math.round(2 * PX));
      ctx.fillRect(Math.round((lx / LW * AW + AW / 2 - 1) * PX),
                   Math.round(ly / LH * AH * PX), d, d);
    }
  }
  if (runner)
    blit(ctx, actorSprite(runner, false),
         runner.pos.x * LW + runner.pos.xOffset, runner.pos.y * LH + runner.pos.yOffset);
}

/* The static start-of-level view of a board, at one canvas pixel per art
   pixel (280x176) - what the level browser shows.  Same sprites as the game,
   and the same five guards the game would keep (the first five met
   bottom-to-top, right-to-left), so a preview is exactly the opening
   position.  Hidden ladders are not drawn, as in play. */
const PREVIEW_TILE = {"#":"brick", "=":"steel", "H":"ladder", "-":"rope",
                      "X":"trap", "$":"gold"};
function drawBoard(c, board) {
  c.imageSmoothingEnabled = false;
  c.fillStyle = "#000";
  c.fillRect(0, 0, TW * AW, TH * AH);
  let guardsLeft = 5, runnerDrawn = false;
  for (let y = TH - 1; y >= 0; y--) {
    for (let x = TW - 1; x >= 0; x--) {
      const ch = board[y * TW + x];
      let sp = null;
      if (PREVIEW_TILE[ch]) sp = SP[PREVIEW_TILE[ch]];
      else if (ch === "G" && guardsLeft > 0) { guardsLeft--; sp = SP.g_stand; }
      else if (ch === "P" && !runnerDrawn) { runnerDrawn = true; sp = SP.r_stand; }
      if (sp) c.drawImage(sp, x * AW, y * AH);
    }
  }
}

/* ========================================================================
   Audio.  Everything is synthesized; there are no audio assets.
   ======================================================================== */
let actx = null, master = null, muted = false;

/* Everything routes through one master gain, so the layered sounds (the
   blaster stacks four voices) sum without clipping. */
function audio() {
  if (actx === null) {
    try { actx = new (window.AudioContext || window.webkitAudioContext)(); }
    catch (e) { actx = false; }
    if (actx) {
      master = actx.createGain();
      master.gain.value = 0.55;
      master.connect(actx.destination);
    }
  }
  if (actx && actx.state === "suspended") actx.resume();
  return actx || null;
}

function tone(freq, dur, type, gain, slideTo, delay) {
  const a = audio(); if (!a) return;
  const t0 = a.currentTime + (delay || 0);
  const o = a.createOscillator(), gn = a.createGain();
  o.type = type || "square";
  o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
  gn.gain.setValueAtTime(gain, t0);
  gn.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
  o.connect(gn); gn.connect(master);
  o.start(t0); o.stop(t0 + dur + 0.02);
}

function noise(dur, gain, cut, cutTo) {
  const a = audio(); if (!a) return;
  const n = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, n, a.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const src = a.createBufferSource(); src.buffer = buf;
  const f = a.createBiquadFilter(); f.type = "lowpass";
  f.frequency.setValueAtTime(cut || 1200, a.currentTime);
  if (cutTo) f.frequency.exponentialRampToValueAtTime(Math.max(60, cutTo), a.currentTime + dur);
  const gn = a.createGain(); gn.gain.value = gain;
  src.connect(f); f.connect(gn); gn.connect(master);
  src.start();
}

/* ---------------------------------------------------------------------
   The blaster: "zee-yoo-yoo-yoo".

   The previous attempt used ring modulation and a tanh waveshaper, which is
   why it came out as a crunch: both generate inharmonic content, and that
   reads as noise rather than as pitch.  This version is deliberately clean
   and tonal - you should be able to hum it.

     zee       a bright square carrier starting high, with a lowpass that
               opens at the attack, so the onset has an edge to it
     yoo-yoo   a SAWTOOTH LFO into the carrier frequency, with negative
               depth.  A sine LFO glides up and down symmetrically, which
               is a wobble; an inverted sawtooth jumps the pitch up and
               then slides it down, once per cycle, which is a "yoo"
     slow      about 8 Hz, so the cycles are heard as separate swoops.
               Around 19 Hz they smear together into a buzz
     descent   the whole thing sweeps downward underneath the warble

   No ring modulation, no waveshaper, no noise burst.  Every knob is an
   argument, so variants can be auditioned from the console:
       blaster({warbleHz: 6, warbleDep: -600, f0: 1500})
       blaster({warbleHz: 12, dur: 0.7})
   --------------------------------------------------------------------- */
let GRIT_CURVE = null;

function gritCurve(amount) {
  const n = 1024, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * amount);
  }
  return curve;
}

function blaster(o, ctxOverride, destOverride) {
  o = o || {};
  const a = ctxOverride || audio();
  if (!a) return;
  const dest = destOverride || master;
  const t = ctxOverride ? 0 : a.currentTime;

  /* Default the shot to exactly as long as the dig takes, so retuning the
     tick rate cannot leave the sound finishing before the brick does. */
  const dur       = o.dur       !== undefined ? o.dur       : DIG_TICKS * TICK_MS / 1000;
  const f0        = o.f0        !== undefined ? o.f0        : 1150;  /* the "zee" */
  const f1        = o.f1        !== undefined ? o.f1        : 190;
  const warbleHz  = o.warbleHz  !== undefined ? o.warbleHz  : 8;     /* the "yoo"s */
  const warbleDep = o.warbleDep !== undefined ? o.warbleDep : -430;
  const cut0      = o.cut0      !== undefined ? o.cut0      : 6000;
  const cut1      = o.cut1      !== undefined ? o.cut1      : 900;
  const trem      = o.trem      !== undefined ? o.trem      : 0.22;
  const grit      = o.grit      !== undefined ? o.grit      : 0;
  const gain      = o.gain      !== undefined ? o.gain      : 0.17;
  const wave      = o.wave      !== undefined ? o.wave      : "square";

  const carrier = a.createOscillator();
  carrier.type = wave;
  carrier.frequency.setValueAtTime(f0, t);
  carrier.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);

  /* the warble.  Sawtooth ramps upward over each cycle, so a NEGATIVE depth
     inverts it: pitch snaps up, then slides down.  That fall is the "yoo". */
  const lfo = a.createOscillator(), depth = a.createGain();
  lfo.type = "sawtooth";
  lfo.frequency.setValueAtTime(warbleHz, t);
  lfo.frequency.linearRampToValueAtTime(warbleHz * 0.65, t + dur);
  depth.gain.setValueAtTime(warbleDep, t);
  lfo.connect(depth);
  depth.connect(carrier.frequency);

  /* brightness follows the pitch down, so the tail is not shrill */
  const lp = a.createBiquadFilter();
  lp.type = "lowpass";
  lp.Q.setValueAtTime(1.2, t);
  lp.frequency.setValueAtTime(cut0, t);
  lp.frequency.exponentialRampToValueAtTime(Math.max(200, cut1), t + dur);

  /* a shallow amplitude dip on the same cycle articulates each "yoo" */
  const tremGain = a.createGain(), tremDepth = a.createGain();
  tremGain.gain.setValueAtTime(1 - trem, t);
  tremDepth.gain.setValueAtTime(trem, t);
  lfo.connect(tremDepth);
  tremDepth.connect(tremGain.gain);

  const env = a.createGain();
  env.gain.setValueAtTime(0.0001, t);
  env.gain.exponentialRampToValueAtTime(gain, t + 0.008);
  env.gain.exponentialRampToValueAtTime(0.0008, t + dur);

  let head = carrier;
  if (grit > 0) {
    const shaper = a.createWaveShaper();
    if (!GRIT_CURVE) GRIT_CURVE = gritCurve(grit);
    shaper.curve = GRIT_CURVE;
    shaper.oversample = "2x";
    head.connect(shaper);
    head = shaper;
  }
  head.connect(lp); lp.connect(tremGain); tremGain.connect(env); env.connect(dest);

  const stop = t + dur + 0.03;
  carrier.start(t); lfo.start(t);
  carrier.stop(stop); lfo.stop(stop);
}

/* The fall is one oscillator held for the whole descent, with its pitch
   ramping down the entire time - so the glide is genuinely continuous and a
   long drop falls further than a short one, instead of every fall replaying
   the same fixed blip. */
let fallVoice = null;

function fallStart() {
  if (muted) return;
  const a = audio(); if (!a) return;
  fallStop();
  const t = a.currentTime;
  const o = a.createOscillator(), gn = a.createGain();
  o.type = "triangle";
  o.frequency.setValueAtTime(920, t);
  o.frequency.exponentialRampToValueAtTime(70, t + 2.2);
  gn.gain.setValueAtTime(0.0001, t);
  gn.gain.exponentialRampToValueAtTime(0.085, t + 0.025);
  o.connect(gn); gn.connect(master);
  o.start(t);
  fallVoice = { o: o, gn: gn };
}

function fallStop() {
  const v = fallVoice;
  if (!v) return;
  fallVoice = null;
  if (!actx) return;
  const t = actx.currentTime;
  v.gn.gain.cancelScheduledValues(t);
  v.gn.gain.setValueAtTime(Math.max(v.gn.gain.value || 0.0001, 0.0001), t);
  v.gn.gain.exponentialRampToValueAtTime(0.0001, t + 0.06);
  v.o.stop(t + 0.09);
}

const SFX = {
  /* The blaster, four layers deep so it reads as a shot rather than a thud:
     a descending "pew", a softer harmonic under it, a bright crack of brick
     shattering that darkens as the debris settles, and a low thump for weight. */
  /* Nothing but the tone: a noise layer here is what made it crunch. */
  shoot:  function () { blaster(); },
  /* And a small thud on touchdown, only after a drop worth hearing. */
  land:   function () { noise(0.09, 0.13, 520); tone(95, 0.13, "sine", 0.11, 55); },
  gold:   function () { tone(880, 0.07, "square", 0.12); tone(1320, 0.10, "square", 0.12, 0, 0.07); },
  trap:   function () { noise(0.24, 0.26, 380); tone(130, 0.22, "square", 0.11, 55); },
  born:   function () { tone(180, 0.18, "triangle", 0.10, 880); },
  dead:   function () { tone(420, 0.55, "sawtooth", 0.14, 55); },
  reveal: function () { [523, 784, 1047].forEach(function (f, i) { tone(f, 0.13, "triangle", 0.10, 0, i * 0.07); }); },
  pass:   function () { [523, 659, 784, 1047].forEach(function (f, i) { tone(f, 0.15, "square", 0.11, 0, i * 0.09); }); },
  win:    function () { [523, 659, 784, 1047, 988, 1047, 1319].forEach(function (f, i) { tone(f, 0.26, "square", 0.12, 0, i * 0.16); }); }
};

function sfx(name) { if (muted) return; const f = SFX[name]; if (f) f(); }


/* ========================================================================
   Input.  Keyboard (for testing on a desktop), touch (ui.js feeds touchDir
   and the shoot buttons in through the functions below) and a gamepad are
   all live at once and fully interchangeable.

   Repeat Actions ("latched"): a direction keeps the runner going after the
   finger or key lifts, until another direction is chosen.  Tapping the
   direction it is already going in, or shooting, stops it.
   ======================================================================== */
const KEYMAP = {
  KeyA: "left",  KeyJ: "left",  ArrowLeft:  "left",
  KeyD: "right", KeyL: "right", ArrowRight: "right",
  KeyW: "up",    KeyI: "up",    ArrowUp:    "up",
  KeyS: "down",  KeyK: "down",  ArrowDown:  "down",
  KeyQ: "shootL", KeyU: "shootL",
  KeyE: "shootR", KeyO: "shootR"
};
const DIR2ACT = { left: A_LEFT, right: A_RIGHT, up: A_UP, down: A_DOWN };

let held = [], latched = false, latchedDir = null;
let touchDir = null;           /* direction currently held on the touch pad */

function refreshAction() {
  const live = held.length ? held[held.length - 1] : (touchDir || padDir);
  if (live) { latchedDir = live; keyAction = DIR2ACT[live]; }
  else if (latched && latchedDir) keyAction = DIR2ACT[latchedDir];
  else keyAction = A_STOP;
}

/* Lift the freeze at the start of a level.  Returns true if it did. */
function wake() {
  if (state !== "ready") return false;
  audio();
  state = "run";
  HOOKS.stateChanged();
  return true;
}

function pauseGame() {
  if (state !== "run") return;
  fallStop();
  state = "pause";
  HOOKS.stateChanged();
}

function resumeGame() {
  if (state !== "pause") return;
  state = "run";
  acc = 0;
  HOOKS.stateChanged();
}

function togglePause() {
  if (state === "run") pauseGame();
  else if (state === "pause") resumeGame();
}

function setLatched(on) {
  latched = !!on;
  if (!latched) latchedDir = null;
  refreshAction();
}

/* A NEW press of a direction (a key going down, a finger landing): with
   Repeat Actions on, pressing the direction already latched stops instead.
   Returns false when the press was consumed as a stop, so the caller does
   not treat the finger as holding that direction. */
function pressDir(d) {
  if (state === "pause") return false;
  wake();
  if (latched && latchedDir === d && !held.length && !touchDir && !padDir) {
    latchedDir = null;
    refreshAction();
    return false;
  }
  return true;
}

/* The finger moved onto a different direction without lifting. */
function setTouchDir(d) {
  if (d === touchDir) return;
  touchDir = d;
  refreshAction();
}

function shoot(dir) {
  if (state === "pause") return;
  wake();
  if (latched) latchedDir = null;
  pendingShoot = dir;
  refreshAction();
}

function onKeyDown(e) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (!HOOKS.keysActive()) return;
  const code = e.code;
  if (code === "Space") {
    e.preventDefault();
    if (!wake()) togglePause();
    return;
  }
  if (code === "KeyR") { e.preventDefault(); startLevel(level); return; }
  if (code === "KeyM") { e.preventDefault(); muted = !muted; if (muted) fallStop(); return; }
  if (code === "KeyT") { e.preventDefault(); HOOKS.toggleRepeat(); return; }
  if (code === "Minus" || code === "NumpadSubtract") { e.preventDefault(); setSpeed(speedIndex - 1); return; }
  if (code === "Equal" || code === "NumpadAdd")      { e.preventDefault(); setSpeed(speedIndex + 1); return; }
  if (code === "BracketLeft")  { e.preventDefault(); startLevel(Math.max(0, level - 1)); return; }
  if (code === "BracketRight") { e.preventDefault(); startLevel(Math.min(LEVELS.length - 1, level + 1)); return; }

  const k = KEYMAP[code];
  if (!k) return;
  e.preventDefault();
  if (e.repeat) return;
  if (k === "shootL") { shoot(-1); return; }
  if (k === "shootR") { shoot(1);  return; }
  if (!pressDir(k)) return;
  if (held.indexOf(k) < 0) held.push(k);
  refreshAction();
}

function onKeyUp(e) {
  const k = KEYMAP[e.code];
  if (!k || k.indexOf("shoot") === 0) return;
  const i = held.indexOf(k);
  if (i >= 0) held.splice(i, 1);
  refreshAction();
}

/* ========================================================================
   Gamepad.  Undocumented on purpose - it just works when a pad is attached.

       D-pad or left stick   move
       A                     shoot right        B      shoot left
       R / RT                shoot right        L / LT shoot left
       Start                 pause              Back   restart the level

   Start and Back matter more than they look. On a phone with a controller
   there is no keyboard at all, so without them there would be no way to
   pause, and no way out of a level you had made unwinnable.

   The API reports button state rather than firing events, so this is polled
   from the frame loop.  Two robustness notes: an 8BitDo Zero has no analog
   stick, and depending on its mode it reports the D-pad either as buttons
   12-15 or as axes 0/1, so both are read; and directions must be
   edge-triggered to lift the frozen start, otherwise holding the D-pad
   through a level transition would skip past the frozen board that holding
   a key correctly does not.
   ======================================================================== */
const PAD_DEADZONE = 0.5;
let padDir = null;             /* direction currently held on the pad */
const padWas = {};             /* previous frame, for edge detection */

function padDown(gp, i) {
  const b = gp.buttons[i];
  return !!b && (typeof b === "object" ? b.pressed : b > 0.5);
}

function pollPad() {
  if (!navigator.getGamepads) return;
  let gp = null;
  const pads = navigator.getGamepads();
  for (let i = 0; i < pads.length; i++)
    if (pads[i] && pads[i].connected) { gp = pads[i]; break; }

  if (!gp) {
    if (padDir !== null) { padDir = null; refreshAction(); }
    return;
  }

  const ax = gp.axes || [];
  const up    = padDown(gp, 12) || ax[1] < -PAD_DEADZONE;
  const down  = padDown(gp, 13) || ax[1] >  PAD_DEADZONE;
  const left  = padDown(gp, 14) || ax[0] < -PAD_DEADZONE;
  const right = padDown(gp, 15) || ax[0] >  PAD_DEADZONE;
  /* vertical wins a diagonal, so ladders stay reliable under a sloppy thumb */
  const dir = up ? "up" : down ? "down" : left ? "left" : right ? "right" : null;

  const edge = function (name, now) {
    const was = padWas[name];
    padWas[name] = now;
    return now && !was;
  };
  const hitDir     = edge("dir",     dir !== null);
  /* Buttons 0 and 1 are POSITIONS in the standard mapping - bottom and
     right - and the standard names them A and B the Xbox way round.  8BitDo
     pads carry Nintendo's physical labelling, where A is the right button
     and B is the bottom one, so the button printed A arrives as index 1 and
     the one printed B as index 0.  Mapped by printed label, not by index. */
  const hitShootR  = edge("shootR",  padDown(gp, 1) || padDown(gp, 5) || padDown(gp, 7));
  const hitShootL  = edge("shootL",  padDown(gp, 0) || padDown(gp, 4) || padDown(gp, 6));
  const hitPause   = edge("pause",   padDown(gp, 9));
  const hitRestart = edge("restart", padDown(gp, 8));

  if (!HOOKS.keysActive()) return;
  if (hitRestart) { startLevel(level); padDir = dir; return; }

  if (state === "ready" && (hitDir || hitShootR || hitShootL || hitPause)) {
    wake();
    /* the input that unfroze must not also pause, matching Space */
    if (hitPause) { if (dir !== padDir) { padDir = dir; refreshAction(); } return; }
  } else if (hitPause) {
    togglePause();
  }

  if (hitShootR) shoot(1);
  if (hitShootL) shoot(-1);
  if (dir !== padDir) { padDir = dir; refreshAction(); }
}

/* ========================================================================
   Level flow
   ======================================================================== */
/* Clamped at the ends rather than wrapping. */
function setSpeed(i) {
  const j = Math.max(0, Math.min(SPEEDS.length - 1, i));
  if (j === speedIndex) return;
  speedIndex = j;
  TICK_MS = BASE_TICK_MS / SPEEDS[speedIndex].rate;
  /* the accumulator can be holding almost a whole OLD tick, which would
     drain into two ticks back to back on the way up */
  acc = 0;
  HOOKS.speedChanged();
}

/* Every level entry starts frozen: choosing a level, advancing, restarting,
   and after being captured or crushed.  The opening of a level is when you
   read the board and plan a route, so it has to be motionless AND unshaded -
   which is why this is its own state and not "pause". */
function startLevel(n) {
  level = n;
  fallStop();
  state = "ready";
  held = []; touchDir = null; latchedDir = null; keyAction = A_STOP; pendingShoot = 0;
  buildLevel(n);
  HOOKS.levelStarted(n);
  HOOKS.stateChanged();
}

function levelPassed() {
  state = "pass";
  passTimer = 34;
  sfx("pass");
  HOOKS.levelCleared(level);
  HOOKS.stateChanged();
}

function tick() {
  if (state === "ready") return;      /* frozen - study the board in safety */
  if (state === "run") {
    /* The original wants you dead centre in the top row, not merely near it */
    if (goldComplete && runner.pos.y === 0 && runner.pos.yOffset === 0) {
      levelPassed();
      return;
    }
    spendLuck();
    if (digging) processDig(); else moveRunner();
    if (state === "run") moveGuards();
    processHoles();
    processBorn();
  } else if (state === "dead") {
    runner.dieTick++;
    if (--deadTimer <= 0) startLevel(level);
  } else if (state === "pass") {
    if (--passTimer <= 0) {
      if (level >= LEVELS.length - 1) {
        state = "done";
        sfx("win");
        HOOKS.stateChanged();
        HOOKS.collectionDone();
      } else startLevel(level + 1);
    }
  }
}

/* The game only advances while its screen is showing: browsing the level
   selector freezes everything, including the death and level-cleared
   timers, and leaves the board exactly as it was. */
let acc = 0, lastTs = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  if (!lastTs) lastTs = ts;
  let dt = ts - lastTs;
  lastTs = ts;
  if (!HOOKS.ticking()) return;
  pollPad();
  if (dt > 250) dt = 250;
  acc += dt;
  let n = 0;
  while (acc >= TICK_MS && n < 5) { acc -= TICK_MS; tick(); n++; }
  if (acc > TICK_MS) acc = 0;
  draw();
}

/* Size the board's backing store for a CSS box of cssW x cssH. */
function sizeBoard(cssW, cssH) {
  const dpr = window.devicePixelRatio || 1;
  cv.style.width = cssW + "px";
  cv.style.height = cssH + "px";
  cv.width  = Math.round(cssW * dpr);
  cv.height = Math.round(cssH * dpr);
  terrainCv.width = cv.width;
  terrainCv.height = cv.height;
  PX = cv.width / (TW * AW);
  ctx.imageSmoothingEnabled = false;
  terrainCtx.imageSmoothingEnabled = false;
  terrainDirty = true;
  draw();
}

function initEngine(canvas) {
  buildAtlas();
  cv = canvas;
  ctx = cv.getContext("2d");
  terrainCv = document.createElement("canvas");
  terrainCtx = terrainCv.getContext("2d");
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  requestAnimationFrame(frame);
}

/* ========================================================================
   Sprite sheet debug view:  index.html?spritesheet
   ======================================================================== */
function spriteSheet() {
  document.body.innerHTML = '<div id="sheet"></div>';
  const box = el("sheet");
  const S = 4;
  function group(title, items) {
    const h = document.createElement("h3"); h.textContent = title; box.appendChild(h);
    const row = document.createElement("div"); row.className = "row";
    items.forEach(function (it) {
      const fig = document.createElement("figure");
      const c = document.createElement("canvas");
      c.width = AW * S; c.height = AH * S;
      c.style.width = (AW * S) + "px";
      c.style.imageRendering = "pixelated";
      c.style.background = "#101418";
      const g = c.getContext("2d");
      g.imageSmoothingEnabled = false;
      if (SP[it]) g.drawImage(SP[it], 0, 0, AW, AH, 0, 0, AW * S, AH * S);
      const cap = document.createElement("figcaption"); cap.textContent = it;
      fig.appendChild(c); fig.appendChild(cap); row.appendChild(fig);
    });
    box.appendChild(row);
  }
  group("terrain", TERRAIN_KEYS.concat(["trap", "trapOpen"]));
  group("blast / refill masks", ["brickMask0", "brickMask1", "brickMask2"]);
  group("runner, right-facing", POSE_KEYS.map(function (k) { return "r_" + k; }).concat(["r_shootDim"]));
  group("runner, left-facing",  POSE_KEYS.map(function (k) { return "r_" + k + "_L"; }));
  group("guard, right-facing",  POSE_KEYS.map(function (k) { return "g_" + k; }));
  group("guard, left-facing",   POSE_KEYS.map(function (k) { return "g_" + k + "_L"; }));
  group("run cycle in order",   RUN_CYCLE.map(function (k) { return "r_" + k; }));
  group("climb cycle in order", ["r_climb", "r_climb_L"]);
  group("hang cycle in order",  HANG_CYCLE.map(function (k) { return "r_" + k; }));
  group("shake cycle in order", SHAKE_CYCLE.map(function (k) { return "g_" + k; }));

  /* every terrain type side by side, at game scale, to judge contrast */
  const h = document.createElement("h3"); h.textContent = "terrain together"; box.appendChild(h);
  const sample = document.createElement("canvas");
  const demo = "#####XXXX=====HH--$$GP......" + "#X#X=#=XH-H-$.$.............";
  sample.width = TW * AW; sample.height = 2 * AH;
  sample.style.width = (TW * AW * S) + "px";
  sample.style.imageRendering = "pixelated";
  drawBoard(sample.getContext("2d"), demo + ".".repeat(TW * TH - demo.length));
  box.appendChild(sample);

  const res = gripCheck();
  const pre = document.createElement("pre");
  pre.textContent = res.join("\n");
  box.appendChild(pre);
}

/* The feet-on-the-ground rule, checked rather than trusted.  Through a
   cycle that advances one frame per step (XMOVE = 2 art px), the contact
   point must move back by exactly one step per frame so it stays put in the
   world: the planted foot is the rightmost pixel of a run frame's bottom
   row, and the gripping hand the rightmost pixel of a hang frame's rope row
   (right-facing; the left-facing frames are mirrors). */
function gripCheck() {
  const step = XMOVE * AW / LW;
  const out = [];
  function contact(grid, row, which) {
    const xs = [];
    for (let x = 0; x < AW; x++) if (grid[row][x] !== ".") xs.push(x);
    return xs.length ? (which === "max" ? Math.max.apply(null, xs) : Math.min.apply(null, xs)) : null;
  }
  function check(name, cycle, row) {
    const xs = cycle.map(function (k) { return contact(ART[k], row, "max"); });
    let ok = true;
    for (let i = 0; i + 1 < xs.length; i++) if (xs[i] - xs[i + 1] !== step) ok = false;
    out.push((ok ? "PASS " : "FAIL ") + name + ": contact x = " + xs.join(", ") +
             " (must fall by " + step + " px per frame)");
    return ok;
  }
  const ok = check("run, planted foot (bottom row)", RUN_CYCLE, AH - 1) &
             check("rope, gripping hand (rope row)", HANG_CYCLE, ROPE_ROW);
  out.forEach(function (l) { console.log(l); });
  return out;
}
