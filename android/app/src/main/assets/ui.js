/* ===========================================================================
   Jim's Levels - phone edition: screens, touch controls, saved progress.

   Three screens.  The game is always landscape; the two level-selector
   screens are always portrait.  On the phone the Android shell (window.LR)
   forces the orientation; in a desktop browser LR is absent, orientation is
   left alone and progress goes to localStorage instead.
   =========================================================================== */
"use strict";

const BRIDGE = window.LR || null;
const COLL = window.COLLECTIONS || [];
const BY_ID = {};
COLL.forEach(function (c) { BY_ID[c.id] = c; });

/* ------------------------------------------------------------- storage
   Only what Jim asked to keep: which levels are cleared, the level being
   played (the app boots straight back into it), and the three settings. */
let S = { v: 1, cleared: {}, current: null,
          settings: { speed: 1, repeat: false, control: "dpad" } };

function loadState() {
  let text = null;
  try { text = BRIDGE ? BRIDGE.load() : localStorage.getItem("jimslevels"); }
  catch (e) { console.error(e); }
  if (!text) return;
  try {
    const o = JSON.parse(text);
    if (o && o.cleared) S.cleared = o.cleared;
    if (o && o.current) S.current = o.current;
    if (o && o.settings) Object.assign(S.settings, o.settings);
  } catch (e) { console.error("saved state unreadable", e); }
}

function saveState() {
  const text = JSON.stringify(S);
  try { if (BRIDGE) BRIDGE.save(text); else localStorage.setItem("jimslevels", text); }
  catch (e) { console.error(e); }
}

function clearedList(cid) { return S.cleared[cid] || []; }
function isCleared(cid, n) { return clearedList(cid).indexOf(n) >= 0; }
function markCleared(cid, n) {
  const l = S.cleared[cid] || (S.cleared[cid] = []);
  if (l.indexOf(n) < 0) { l.push(n); l.sort(function (a, b) { return a - b; }); }
}
function firstUncleared(cid) {
  const n = BY_ID[cid].levels.length;
  for (let i = 0; i < n; i++) if (!isCleared(cid, i)) return i;
  return -1;
}

/* ------------------------------------------------------------- screens */
let curScreen = null;     /* "game", "collections" or "levels" */
/* The game currently loaded into the engine (its board stays in memory
   while the selector is open), or null if there is none. */
let game = null;            /* { cid, level } */

function setOrientation(o) {
  if (BRIDGE && BRIDGE.setOrientation) BRIDGE.setOrientation(o);
}

function show(name) {
  curScreen = name;
  ["game", "collections", "levels"].forEach(function (id) {
    el(id).classList.toggle("hide", id !== name);
  });
  setOrientation(name === "game" ? "landscape" : "portrait");
  const canReturn = !!game && state !== "done";
  document.querySelectorAll(".toGame").forEach(function (b) {
    b.classList.toggle("hide", !canReturn);
  });
  if (name === "game") layoutGame();
  if (name === "collections") refreshCollections();
}

HOOKS.ticking = function () { return curScreen === "game"; };
HOOKS.keysActive = function () { return curScreen === "game"; };

function collName(cid) { return BY_ID[cid] ? BY_ID[cid].name : cid; }

/* Start playing collection `cid` at level n - unless that very level is
   already loaded, in which case just go back to it exactly as it was
   (paused, if it was running).  Only choosing a DIFFERENT level abandons
   the one in progress. */
function playLevel(cid, n) {
  if (game && game.cid === cid && game.level === n && state !== "done") {
    show("game");
    return;
  }
  game = { cid: cid, level: n };
  LEVELS = BY_ID[cid].levels;
  el("doneOv").classList.add("hide");
  show("game");
  startLevel(n);
}

function backToGame() {
  if (game && state !== "done") show("game");
}

/* Opening the selector pauses a running game; it does not end it. */
function openSelector() {
  pauseGame();
  openLevels(game ? game.cid : COLL[0].id);
}

/* ------------------------------------------------------------- engine hooks */
HOOKS.levelStarted = function (n) {
  game.level = n;
  S.current = { c: game.cid, l: n };
  saveState();
};

HOOKS.levelCleared = function (n) {
  markCleared(game.cid, n);
  const len = BY_ID[game.cid].levels.length;
  let next = n + 1 < len ? n + 1 : firstUncleared(game.cid);
  if (next < 0) next = n;
  S.current = { c: game.cid, l: next };
  saveState();
};

HOOKS.collectionDone = function () {
  const c = BY_ID[game.cid];
  const left = c.levels.length - clearedList(game.cid).length;
  el("doneInfo").textContent = c.name + ": " +
    (left ? "you reached the last level - " + left + " still to clear."
          : "every one of the " + c.levels.length + " levels cleared!");
  el("doneOv").classList.remove("hide");
};

HOOKS.stateChanged = function () {
  const paused = state === "pause";
  el("pauseOv").classList.toggle("hide", !paused);
  if (game) el("pauseInfo").textContent = collName(game.cid) + " · level " + (level + 1);
  const cue = el("cue");
  if (state === "ready" && game) {
    cue.textContent = collName(game.cid) + " · level " + (level + 1) +
                      "  —  move or shoot to start";
    /* in whichever half of the board the runner is not, so it never hides
       the runner or the ground around it */
    cue.classList.toggle("top", !!runner && runner.pos.y >= TH / 2);
    cue.classList.remove("hide");
  } else cue.classList.add("hide");
  renderPause();
};

HOOKS.speedChanged = function () {
  S.settings.speed = speedIndex;
  saveState();
  renderSpeed();
};

HOOKS.toggleRepeat = function () { setRepeat(!S.settings.repeat); };

window.onAppPause = function () { pauseGame(); };

/* Android back: game -> selector (paused) -> collections -> game; exits
   only from the collections screen when there is no game to go back to. */
window.onBack = function () {
  if (curScreen === "game") { openSelector(); return true; }
  if (curScreen === "levels") { openCollections(); return true; }
  if (curScreen === "collections" && game && state !== "done") { backToGame(); return true; }
  return false;
};

/* ------------------------------------------------------------- small buttons */
const SPEED_LABEL = ["SLOW", "MID", "FAST"];

function renderSpeed() {
  const n = speedIndex + 1;
  let chev = "";
  for (let i = 0; i < 3; i++)
    chev += '<path d="M' + (3 + i * 6) + ' 6l6 6-6 6" fill="none" stroke-width="2.6" ' +
            'stroke="' + (i < n ? "#dfe5ea" : "#46525e") + '"/>';
  el("bSpeed").innerHTML = '<svg viewBox="0 0 24 24">' + chev + '</svg><span>' +
                           SPEED_LABEL[speedIndex] + "</span>";
}

function renderRepeat() {
  const on = S.settings.repeat;
  el("bRepeat").innerHTML = '<span>REPEAT</span><b class="' + (on ? "on" : "off") + '">' +
                            (on ? "ON" : "OFF") + "</b>";
}

function renderControl() {
  const stick = S.settings.control === "stick";
  el("bControl").innerHTML = stick
    ? '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="#dfe5ea" stroke-width="2"/><circle cx="12" cy="12" r="4"/></svg><span>STICK</span>'
    : '<svg viewBox="0 0 24 24"><path d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7z"/></svg><span>D-PAD</span>';
  el("dpad").classList.toggle("hide", stick);
  el("stick").classList.toggle("hide", !stick);
}

function renderPause() {
  const paused = state === "pause";
  el("bPause").classList.toggle("alert", paused);
  el("bPause").innerHTML = paused
    ? '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z"/></svg><span>RESUME</span>'
    : '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg><span>PAUSE</span>';
}

function setRepeat(on) {
  S.settings.repeat = !!on;
  setLatched(on);
  saveState();
  renderRepeat();
}

function setControl(mode) {
  S.settings.control = mode;
  releasePad();
  saveState();
  renderControl();
}

/* ------------------------------------------------------------- layout */
const PANEL_MIN = 150;      /* CSS px; a thumb needs this much */
const FRAME_BORDER = 4;     /* #frame border, both sides */

function layoutGame() {
  if (curScreen !== "game") return;
  const g = el("game"), cs = getComputedStyle(g);
  const W = g.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const H = g.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const minPanel = Math.max(PANEL_MIN, W * 0.17);
  let bw = Math.min(W - 2 * minPanel - FRAME_BORDER, (H - FRAME_BORDER - 8) * (TW * AW) / (TH * AH));
  bw = Math.max(120, Math.floor(bw));
  const bh = Math.floor(bw * (TH * AH) / (TW * AW));
  const panel = Math.max(0, Math.floor((W - bw - FRAME_BORDER) / 2));
  el("leftPanel").style.width = panel + "px";
  el("rightPanel").style.width = panel + "px";
  sizeBoard(bw, bh);
}

/* ------------------------------------------------------------- touch: movement
   The whole pad area takes the touch, and the touch POSITION picks the
   direction, so a thumb can slide from one direction to another without
   lifting.  One pointer steers at a time (the newest); shooting with the
   other thumb is independent. */
let padPointer = null;
let padSuppressed = null;   /* a press that only stopped a latched run */
let stickOrigin = null, stickDir = null;

function padZone(e) {
  const r = el("pad").getBoundingClientRect();
  const fy = (e.clientY - r.top) / r.height;
  if (fy < 0.22) return "up";
  if (fy > 0.78) return "down";
  return (e.clientX - r.left) < r.width / 2 ? "left" : "right";
}

function showZone(d) {
  el("dpad").querySelectorAll(".z").forEach(function (z) {
    z.classList.toggle("on", !!d && z.classList.contains(d));
  });
}

/* A finger arrives on direction d (a new press) */
function dirPressed(d) {
  if (pressDir(d)) { padSuppressed = null; setTouchDir(d); }
  else { padSuppressed = d; setTouchDir(null); }
}

/* The finger slid to direction d (d may be null in the stick's dead zone) */
function dirSlid(d) {
  if (padSuppressed !== null) {
    if (d === padSuppressed) return;
    padSuppressed = null;
    if (d) { dirPressed(d); return; }
  }
  if (d && !touchDir && !held.length) { dirPressed(d); return; }
  setTouchDir(d);
}

function releasePad() {
  padPointer = null;
  padSuppressed = null;
  stickOrigin = null; stickDir = null;
  el("stick").classList.remove("active");
  showZone(null);
  setTouchDir(null);
}

const STICK_DEAD = 14, STICK_KEEP = 9, STICK_R = 42;

function stickDirection(dx, dy, cur) {
  const r = Math.hypot(dx, dy);
  if (r < (cur ? STICK_KEEP : STICK_DEAD)) return null;
  const ax = Math.abs(dx), ay = Math.abs(dy);
  /* a little hysteresis, so a thumb near the diagonal does not flicker */
  let horiz;
  if (cur === "left" || cur === "right") horiz = ax * 1.3 > ay;
  else if (cur === "up" || cur === "down") horiz = ax > ay * 1.3;
  else horiz = ax > ay;
  return horiz ? (dx < 0 ? "left" : "right") : (dy < 0 ? "up" : "down");
}

function placeStick(x, y, kx, ky) {
  const r = el("stick").getBoundingClientRect();
  const b = el("stickBase").style, k = el("stickKnob").style;
  b.left = (x - r.left) + "px"; b.top = (y - r.top) + "px";
  k.left = (kx - r.left) + "px"; k.top = (ky - r.top) + "px";
}

function onPadDown(e) {
  e.preventDefault();
  audio();
  try { el("pad").setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
  padPointer = e.pointerId;
  padSuppressed = null;
  if (S.settings.control === "stick") {
    stickOrigin = { x: e.clientX, y: e.clientY };
    stickDir = null;
    el("stick").classList.add("active");
    placeStick(e.clientX, e.clientY, e.clientX, e.clientY);
    setTouchDir(null);
  } else {
    const d = padZone(e);
    showZone(d);
    dirPressed(d);
  }
}

function onPadMove(e) {
  if (e.pointerId !== padPointer) return;
  e.preventDefault();
  if (S.settings.control === "stick") {
    if (!stickOrigin) return;
    const dx = e.clientX - stickOrigin.x, dy = e.clientY - stickOrigin.y;
    const r = Math.hypot(dx, dy), f = r > STICK_R ? STICK_R / r : 1;
    placeStick(stickOrigin.x, stickOrigin.y, stickOrigin.x + dx * f, stickOrigin.y + dy * f);
    const d = stickDirection(dx, dy, stickDir);
    if (d !== stickDir) { stickDir = d; dirSlid(d); }
  } else {
    const d = padZone(e);
    showZone(d);
    dirSlid(d);
  }
}

function onPadUp(e) {
  if (e.pointerId !== padPointer) return;
  releasePad();
}

/* ------------------------------------------------------------- touch: shooting */
function shootDown(dir, btn) {
  return function (e) {
    e.preventDefault();
    audio();
    try { btn.setPointerCapture(e.pointerId); } catch (err) { /* fine */ }
    btn.classList.add("on");
    shoot(dir);
  };
}
function shootUp(btn) { return function () { btn.classList.remove("on"); }; }

/* ------------------------------------------------------------- selector */
function overlayText(cls, text) {
  const d = document.createElement("div");
  d.className = "txt " + cls;
  d.textContent = text;
  return d;
}

function previewCanvas() {
  const c = document.createElement("canvas");
  c.width = TW * AW; c.height = TH * AH;
  return c;
}

const collCards = {};

function buildCollections() {
  const list = el("collList");
  list.textContent = "";
  COLL.forEach(function (c) {
    const card = document.createElement("div");
    card.className = "card";
    const cv0 = previewCanvas();
    drawBoard(cv0.getContext("2d"), c.levels[0]);
    card.appendChild(cv0);
    card.appendChild(overlayText("name", c.name));
    const count = overlayText("count", "");
    card.appendChild(count);
    const bar = document.createElement("div");
    bar.className = "bar";
    const fill = document.createElement("i");
    bar.appendChild(fill);
    card.appendChild(bar);
    card.addEventListener("click", function () { openLevels(c.id); });
    list.appendChild(card);
    collCards[c.id] = { card: card, count: count, fill: fill };
  });
}

function refreshCollections() {
  let total = 0, done = 0;
  COLL.forEach(function (c) {
    const n = c.levels.length, k = clearedList(c.id).length;
    total += n; done += k;
    const cc = collCards[c.id];
    cc.count.textContent = n + (n === 1 ? " level" : " levels") + " · " + k + " cleared";
    cc.fill.style.width = (100 * k / n) + "%";
  });
  el("grandTotal").textContent = done + " / " + total + " cleared";
}

function openCollections() {
  show("collections");
}

let levelsBuiltFor = null, levelCards = [], scrollTarget = null;

const lazyDraw = ("IntersectionObserver" in window) ? new IntersectionObserver(function (entries) {
  entries.forEach(function (en) {
    if (!en.isIntersecting) return;
    const c = en.target;
    drawBoard(c.getContext("2d"), c._board);
    lazyDraw.unobserve(c);
  });
}, { rootMargin: "800px 0px" }) : null;

function buildLevels(cid) {
  const list = el("levelList");
  list.textContent = "";
  levelCards = [];
  BY_ID[cid].levels.forEach(function (board, i) {
    const card = document.createElement("div");
    card.className = "card";
    const c = previewCanvas();
    c._board = board;
    card.appendChild(c);
    if (lazyDraw) lazyDraw.observe(c); else drawBoard(c.getContext("2d"), board);
    card.appendChild(overlayText("num", String(i + 1)));
    card.appendChild(overlayText("clr", "CLEARED!"));
    card.appendChild(overlayText("tag", "▶ in progress"));
    card.addEventListener("click", function () { playLevel(cid, i); });
    list.appendChild(card);
    levelCards.push(card);
  });
  levelsBuiltFor = cid;
}

function refreshLevels(cid) {
  levelCards.forEach(function (card, i) {
    const cl = isCleared(cid, i);
    card.classList.toggle("cleared", cl);
    card.querySelector(".clr").classList.toggle("hide", !cl);
    const cur = !!game && game.cid === cid && game.level === i && state !== "done";
    card.classList.toggle("current", cur);
    card.querySelector(".tag").classList.toggle("hide", !cur);
  });
}

function openLevels(cid) {
  if (levelsBuiltFor !== cid) buildLevels(cid);
  refreshLevels(cid);
  el("levelsTitle").textContent = collName(cid);
  show("levels");
  let n = (game && game.cid === cid) ? game.level : firstUncleared(cid);
  if (n < 0) n = 0;
  scrollTarget = levelCards[n] || null;
  scrollToTarget();
  /* the switch to portrait arrives a moment later and changes every card's
     size, so aim again when it does (and stop as soon as the user scrolls) */
  setTimeout(function () { scrollTarget = null; }, 1500);
}

function scrollToTarget() {
  if (scrollTarget && curScreen === "levels") scrollTarget.scrollIntoView({ block: "center" });
}

/* ------------------------------------------------------------- boot */
function boot() {
  loadState();
  initEngine(el("cv"));
  if (DEBUG) window.UI = { S: S, markCleared: function (cid, n) { markCleared(cid, n); saveState(); },
                           playLevel: playLevel, setRepeat: setRepeat };
  if (/[?&]spritesheet\b/.test(location.search)) {
    document.body.style.overflow = "auto";
    spriteSheet();
    return;
  }

  setSpeed(S.settings.speed);
  setLatched(S.settings.repeat);
  renderSpeed(); renderRepeat(); renderControl(); renderPause();
  buildCollections();

  const pad = el("pad");
  pad.addEventListener("pointerdown", onPadDown);
  pad.addEventListener("pointermove", onPadMove);
  pad.addEventListener("pointerup", onPadUp);
  pad.addEventListener("pointercancel", onPadUp);
  [["shootL", -1], ["shootR", 1]].forEach(function (p) {
    const b = el(p[0]);
    b.addEventListener("pointerdown", shootDown(p[1], b));
    b.addEventListener("pointerup", shootUp(b));
    b.addEventListener("pointercancel", shootUp(b));
  });
  /* the small buttons act on click (a completed tap), so brushing one with
     a thumb on the way to a big control does nothing */
  el("bControl").addEventListener("click", function () {
    setControl(S.settings.control === "stick" ? "dpad" : "stick");
  });
  el("bRepeat").addEventListener("click", function () { setRepeat(!S.settings.repeat); });
  el("bRestart").addEventListener("click", function () { if (game) startLevel(level); });
  el("bLevels").addEventListener("click", openSelector);
  el("bSpeed").addEventListener("click", function () { setSpeed((speedIndex + 1) % SPEEDS.length); });
  el("bPause").addEventListener("click", function () { togglePause(); });
  el("doneOv").addEventListener("click", function () { openLevels(game.cid); });
  document.querySelectorAll(".toGame").forEach(function (b) {
    b.addEventListener("click", backToGame);
  });
  el("toColl").addEventListener("click", openCollections);
  /* any audio has to be unlocked by a gesture */
  document.addEventListener("pointerdown", function () { audio(); }, { capture: true });
  ["levels", "collections"].forEach(function (id) {
    el(id).addEventListener("touchstart", function () { scrollTarget = null; }, { passive: true });
  });

  function onResize() {
    if (curScreen === "game") layoutGame();
    else scrollToTarget();
  }
  window.addEventListener("resize", onResize);
  if (window.visualViewport) window.visualViewport.addEventListener("resize", onResize);

  const cur = S.current;
  if (cur && BY_ID[cur.c] && cur.l >= 0 && cur.l < BY_ID[cur.c].levels.length) {
    playLevel(cur.c, cur.l);
  } else {
    openCollections();
  }
}

boot();
