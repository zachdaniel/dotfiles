"use strict";

// Hammerspoon 2 config: a port of ../hammerspoon/init.lua. Needs macOS 27.

// Lets the hs2 command line tool talk to this config
hs.ipc.start();

const REX_BUNDLE_ID = "com.superlogical.rex";

const PaperWM = hs.spoons.load("PaperWM");
PaperWM.defaultWidth = 0.5;

// Exclude Stickies from tiling so its windows float
PaperWM.windowFilter.rejectApp("Stickies");

// Rex (build ~1992+) disables its green zoom/full-screen button, so PaperWM
// would skip its windows (they still resize fine)
PaperWM.alwaysTile = [REX_BUNDLE_ID];

// move focused window to the active space on the next screen
function moveWindowToNextScreen() {
  const win = hs.window.focusedWindow();
  const screen = win?.screen?.next();
  if (win && screen) PaperWM.space.moveWindowToScreen(win, screen);
}

// focus the frontmost window on the next screen
function focusNextScreen() {
  const screen = (hs.window.focusedWindow()?.screen ?? hs.mouse.getCurrentScreen())?.next();
  if (!screen) return;

  // off-strip windows overhang the neighbouring display, so trust PaperWM's
  // state over win.screen for tiled windows. It's empty while paused.
  const space = screen.currentSpace;
  const tiledHere = new Set(space ? PaperWM.state.columns(space.id).flat().map((win) => win.id) : []);
  hs.window.orderedWindows() // front to back
    .find((win) => tiledHere.has(win.id) || (!PaperWM.state.isTiled(win.id) && win.screen?.id === screen.id))
    ?.focus();
}

// switch to a new focused window in tiled grid (aligned with aerospace).
// Bound in their own modal: Rex handles these keys itself while frontmost (see
// rexHandlesNav below).
const NAV_HOTKEYS = {
  focus_left:          [["cmd", "shift"], "h"],
  focus_down:          [["cmd", "shift"], "j"],
  focus_up:            [["cmd", "shift"], "k"],
  focus_right:         [["cmd", "shift"], "l"],
};

const TILING_HOTKEYS = {
  // move windows around in tiled grid (aligned with aerospace)
  swap_left:           [["alt", "shift"], "h"],
  swap_down:           [["alt", "shift"], "j"],
  swap_up:             [["alt", "shift"], "k"],
  swap_right:          [["alt", "shift"], "l"],

  // join windows (aligned with aerospace)
  slurp_in:            [["cmd", "alt"], "i"],
  barf_out:            [["cmd", "alt"], "o"],

  // position and resize focused window
  center_window:       [["alt", "cmd"], "c"],
  full_width:          [["cmd", "shift"], "return"],
  cycle_width:         [["alt", "cmd"], "r"],
  reverse_cycle_width: [["ctrl", "alt", "cmd"], "r"],

  // increase/decrease width (aligned with aerospace resize)
  increase_width:      [["alt", "shift"], "="],
  decrease_width:      [["alt", "shift"], "-"],

  // move the focused window into / out of the tiling layer
  toggle_floating:     [["alt", "cmd", "shift"], "escape"],

  // switch to a new Mission Control space
  switch_space_l:      [["alt", "cmd"], ","],
  switch_space_r:      [["alt", "cmd"], "."],
  switch_space_1:      [["alt"], "1"],
  switch_space_2:      [["alt"], "2"],

  // move focused window to a new space and tile. Only works for a space
  // that's showing on another display.
  move_window_1:       [["alt", "shift"], "1"],
};

// Modals with no trigger key: entered/exited programmatically. Hotkeys bound to
// them are only active while the modal is entered, i.e. while tiling is running
// (and for navModal, while Rex isn't frontmost).
function modalFor(hotkeys) {
  const modal = hs.hotkey.createModal();
  for (const [name, [mods, key]] of Object.entries(hotkeys)) modal.bind(mods, key, PaperWM.actions[name]);
  return modal;
}
const tilingModal = modalFor(TILING_HOTKEYS);
const navModal = modalFor(NAV_HOTKEYS);

let tilingPaused = false;

// Rex (terminal multiplexer) takes cmd+shift+hjkl while frontmost: it moves
// between nvim windows and Rex panes, and at the edge of the Rex window calls
// back in through hammerspoon2://paperwm?action=focus_<direction>.
//
// Only Rex's terminal windows run its keymap; its other windows (Settings)
// would just beep, so PaperWM keeps the keys there. Older builds gave terminal
// windows an AXIdentifier of session-AppWindow-N; build 2348 dropped it, so
// also recognise them by their pane layout ("Split layout" split group).
function rexHandlesNav() {
  const win = hs.window.focusedWindow();
  if (!win || win.application?.bundleID !== REX_BUNDLE_ID) return false;

  const el = win.axElement();
  const id = el.attributeValue("AXIdentifier");
  if (typeof id === "string") return id.startsWith("session-");

  const isTerminal = (e) => e.role === "AXTextArea" && e.elementDescription === "Terminal";
  // a single unsplit (or zoomed) pane may not sit in a split group
  return el.children().some((child) =>
    (child.role === "AXSplitGroup" && child.elementDescription === "Split layout")
      || isTerminal(child)
      || child.children().some(isTerminal));
}

function updateNavKeys() {
  if (!tilingPaused && !rexHandlesNav()) navModal.enter();
  else navModal.exit();
}

// Focus moving between Rex's own windows doesn't activate an app, so watch Rex
// for it directly. Rex may not answer yet when it has only just launched.
function watchRexWindows(app, retries = 5) {
  try {
    hs.ax.on(app.axElement(), "AXFocusedWindowChanged", updateNavKeys);
  } catch (err) {
    if (retries > 0 && app.isRunning) hs.timer.doAfter(1, () => watchRexWindows(app, retries - 1));
    else console.error(`Can't watch Rex's windows: ${err.message}`);
  }
}

// vim keys in Slack
const slackVim = require("./slack_vim.js");
slackVim.start();

hs.application.on("didActivate", (app) => {
  updateNavKeys();
  slackVim.appActivated(app);
});
hs.application.on("didLaunch", (app) => {
  if (app?.bundleID === REX_BUNDLE_ID) watchRexWindows(app);
});

const rexApp = hs.application.matchingBundleID(REX_BUNDLE_ID);
if (rexApp) watchRexWindows(rexApp);

hs.urlevent.bind("paperwm", (_name, params) => {
  const action = params.action ?? "";
  if (!tilingPaused && Object.hasOwn(PaperWM.actions, action)) PaperWM.actions[action]();
});

function startTiling() {
  PaperWM.start();
  tilingModal.enter();
  tilingPaused = false;
  updateNavKeys();
}

// PaperWM.stop() stops managing windows; PaperWM.start() re-scans and re-tiles
function pauseTiling() {
  tilingModal.exit();
  PaperWM.stop();
  tilingPaused = true;
  updateNavKeys();
}

function toggleTiling() {
  hs.ui.alert(tilingPaused ? "Tiling resumed" : "Tiling paused").duration(2).show();
  if (tilingPaused) startTiling();
  else pauseTiling();
}

// always active, even while paused
hs.hotkey.bind(["cmd", "alt", "ctrl"], "p", toggleTiling);
hs.hotkey.bind(["cmd", "shift"], "m", focusNextScreen);
hs.hotkey.bind(["alt", "shift"], "m", moveWindowToNextScreen);

startTiling();
