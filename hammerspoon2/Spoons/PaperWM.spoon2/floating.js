"use strict";

const { same } = require("./geometry.js");

const SETTINGS_KEY = "PaperWM_is_floating";

const Floating = module.exports = {};
let PaperWM;

Floating.init = function (paperwm) { PaperWM = paperwm; };

function persist() { hs.userdefaults.set(SETTINGS_KEY, [...PaperWM.state.floating]); }

Floating.isFloating = function (win) { return PaperWM.state.floating.has(win.id); };

Floating.remove = function (win) {
  PaperWM.state.floating.delete(win.id);
  persist();
};

// Restore the windows that were floating before a reload or pause
Floating.restore = function () {
  for (const id of hs.userdefaults.get(SETTINGS_KEY) ?? []) {
    const win = hs.window.forID(id);
    if (win && PaperWM.windowFilter.isWindowAllowed(win)) PaperWM.state.floating.add(id);
  }
  persist();
};

// Move a window (by default the focused one) into or out of the tiling layer
Floating.toggle = function (win = hs.window.focusedWindow()) {
  if (!win) return;
  const { state, windows, tiling } = PaperWM;

  let space;
  if (state.floating.delete(win.id)) {
    space = windows.addWindow(win);
  } else {
    state.floating.add(win.id);
    space = windows.removeWindow(win, true);
  }
  persist();

  if (space !== undefined) {
    win.focus();
    tiling.tileSpace(space);
  }
};

// Bring every untiled window to the front
Floating.focusAll = function () {
  const focused = hs.window.focusedWindow();
  for (const win of hs.window.visibleWindows()) {
    if (!PaperWM.state.isTiled(win.id) && !same(win, focused)) win.focus();
  }
  focused?.focus();
};
