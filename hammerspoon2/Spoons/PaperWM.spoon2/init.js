"use strict";

// PaperWM for Hammerspoon 2: a fork of https://github.com/mogenson/PaperWM.spoon
// (MIT, see LICENSE), translated from Lua at commit 8a7ab83.
//
// The layout logic follows the original function for function. What differs:
//  - Rows and columns count from 0, and spaces are tracked by HSSpace.id.
//  - Windows that refuse the height they're given are left alone instead of
//    being retiled forever (see moveWindow in windows.js).
//  - Vertical swaps at the edge of a column do nothing. The original dropped
//    the window from the layout.
//  - Nothing is tiled after stop(), even if a window was still moving, and the
//    layout is forgotten. The original kept it, and could go on using it.
//  - Windows can't be moved to a hidden space: macOS 27.3 blocked it. Moving to
//    a space showing on another display works.
//  - Not ported: swipe, mouse drag/lift/scroll, external_bar, default hotkeys.

const PaperWM = {
  // Space around and between windows: a number, or { top, bottom, left, right }
  windowGap: 8,
  // Ratios to use when cycling widths and heights
  windowRatios: [0.23607, 0.38195, 0.61804],
  // Width of new windows as a ratio of the screen, null to keep the app's own
  defaultWidth: null,
  // How much of an off-screen window stays visible at the screen edge
  screenMargin: 1,
  // Move the mouse to the middle of the screen after switching spaces
  centerMouse: true,
  // Bundle IDs of apps to tile even though their zoom button is disabled
  alwaysTile: [],
  // Windows to manage
  windowFilter: hs.windowfilter.create().setOverrideRule({
    visible: true,
    fullscreen: false,
    hasTitlebar: true,
    allowRoles: "AXStandardWindow",
  }),
};
module.exports = PaperWM;

PaperWM.state = require("./state.js");
PaperWM.windows = require("./windows.js");
PaperWM.tiling = require("./tiling.js");
PaperWM.floating = require("./floating.js");
PaperWM.space = require("./space.js");
PaperWM.events = require("./events.js");

const { state, windows, tiling, floating, space, events } = PaperWM;
for (const module of [state, windows, tiling, floating, space, events]) module.init(PaperWM);

// Start tiling windows automatically
PaperWM.start = function () {
  if (!hs.screen.screensHaveSeparateSpaces()) {
    console.error("PaperWM: turn on 'Displays have separate Spaces' in System Settings > Desktop & Dock");
  }
  state.startWatching();
  floating.restore();
  windows.refreshWindows();
  events.start();
  return PaperWM;
};

// Stop tiling, and bring every window fully on screen
PaperWM.stop = function () {
  events.stop();
  state.clear();
  for (const win of PaperWM.windowFilter.windows()) windows.fitOnScreen(win);
  return PaperWM;
};

const { Direction } = windows;
PaperWM.actions = {
  start_events: () => PaperWM.start(),
  stop_events: () => PaperWM.stop(),
  refresh_windows: () => windows.refreshWindows(),
  dump_state: () => state.dump(),
  toggle_floating: () => floating.toggle(),
  focus_floating: () => floating.focusAll(),
  focus_left: () => windows.focusWindow(Direction.LEFT),
  focus_right: () => windows.focusWindow(Direction.RIGHT),
  focus_up: () => windows.focusWindow(Direction.UP),
  focus_down: () => windows.focusWindow(Direction.DOWN),
  focus_prev: () => windows.focusWindow(Direction.PREVIOUS),
  focus_next: () => windows.focusWindow(Direction.NEXT),
  swap_left: () => windows.swapWindows(Direction.LEFT),
  swap_right: () => windows.swapWindows(Direction.RIGHT),
  swap_up: () => windows.swapWindows(Direction.UP),
  swap_down: () => windows.swapWindows(Direction.DOWN),
  center_window: () => windows.centerWindow(),
  full_width: () => windows.toggleFullWidth(),
  increase_width: () => windows.increaseWindowSize("w", 1),
  decrease_width: () => windows.increaseWindowSize("w", -1),
  increase_height: () => windows.increaseWindowSize("h", 1),
  decrease_height: () => windows.increaseWindowSize("h", -1),
  cycle_width: () => windows.cycleWindowSize("w", 1),
  cycle_height: () => windows.cycleWindowSize("h", 1),
  reverse_cycle_width: () => windows.cycleWindowSize("w", -1),
  reverse_cycle_height: () => windows.cycleWindowSize("h", -1),
  slurp_in: () => windows.slurpWindow(),
  barf_out: () => windows.barfWindow(),
  switch_space_l: () => space.incrementSpace(-1),
  switch_space_r: () => space.incrementSpace(1),
};
for (let n = 1; n <= 9; n++) {
  PaperWM.actions[`switch_space_${n}`] = () => space.switchToSpace(n);
  PaperWM.actions[`move_window_${n}`] = () => space.moveWindowToSpace(n);
  PaperWM.actions[`focus_window_${n}`] = () => windows.focusWindowAt(n);
}
