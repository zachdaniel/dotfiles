"use strict";

const { same, spaceOf, forgetFrame } = require("./geometry.js");

const WINDOW_EVENTS = [
  "windowFocused", "windowVisible", "windowNotVisible",
  "windowFullscreened", "windowUnfullscreened", "windowDestroyed",
];

const Events = module.exports = {};
let PaperWM;
let running = false;

Events.init = function (paperwm) { PaperWM = paperwm; };

function handleLater(win, event) {
  hs.timer.doAfter(hs.window.animationDuration, () => { if (running) Events.handle(win, event); });
}

// A new window becomes visible, and often focused, before macOS puts it on a
// space. It's kept in state.pendingWindow meanwhile: adding it is retried once,
// and its focus event waits until after that.
Events.handle = function (win, event) {
  const { state, windows, floating, tiling } = PaperWM;

  if (floating.isFloating(win)) {
    if (event === "windowDestroyed") {
      floating.remove(win);
      forgetFrame(win.id);
    }
    return;
  }

  let space;
  switch (event) {
    case "windowFocused":
      if (same(win, state.pendingWindow)) return handleLater(win, event);
      if (same(win, state.prevFocusedWindow)) return;
      state.prevFocusedWindow = win; // for addWindow()
      space = spaceOf(win);
      break;
    case "windowVisible":
    case "windowUnfullscreened":
      space = windows.addWindow(win);
      if (same(win, state.pendingWindow)) {
        state.pendingWindow = null; // that was the second try
      } else if (space === undefined) {
        state.pendingWindow = win;
        return handleLater(win, event);
      }
      break;
    case "windowNotVisible":
      space = windows.removeWindow(win);
      break;
    case "windowFullscreened":
      space = windows.removeWindow(win, true);
      break;
    case "windowMoved":
      space = spaceOf(win);
      break;
    case "windowDestroyed":
      forgetFrame(win.id);
      break;
  }

  if (space !== undefined) tiling.tileSpace(space);
};

const onWindowEvent = (win, _app, event) => { if (win) Events.handle(win, event); };

// Displays report several changes in a row when they're plugged in or out
let screenTimer = null;
function onScreenChange() {
  screenTimer ??= hs.timer.doAfter(hs.window.animationDuration, () => {
    screenTimer = null;
    if (running) PaperWM.windows.refreshWindows();
  });
}

Events.start = function () {
  if (running) return;
  running = true;
  for (const event of WINDOW_EVENTS) PaperWM.windowFilter.on(event, onWindowEvent);
  hs.screen.on("change", onScreenChange);
};

Events.stop = function () {
  if (!running) return;
  running = false;
  for (const event of WINDOW_EVENTS) PaperWM.windowFilter.off(event, onWindowEvent);
  hs.screen.off("change", onScreenChange);
  PaperWM.state.stopWatching();
};
