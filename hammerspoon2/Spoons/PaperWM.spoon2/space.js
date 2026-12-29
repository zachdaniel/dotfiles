"use strict";

const { same, spaceOf } = require("./geometry.js");

const Space = module.exports = {};
let PaperWM;

Space.init = function (paperwm) { PaperWM = paperwm; };

// Every space, in Mission Control order, one screen after another
function allSpaces() { return hs.screen.all().flatMap((screen) => screen.spaces); }

// Switch to a space, and keep focus on a window in it: macOS likes to hand
// focus back to the space it came from
async function focusSpace(space, win) {
  if (!same(hs.screen.focusedSpace(), space)) {
    try {
      await space.goto();
    } catch (err) {
      console.error(`PaperWM: can't switch to space ${space.id}: ${err.message}`);
      return;
    }
  }

  if (win) {
    win.focus();
    const deadline = hs.timer.secondsSinceEpoch() + 1;
    let held = 0;
    const timer = hs.timer.doEvery(Math.max(hs.window.animationDuration, 0.05), () => {
      if (same(hs.window.focusedWindow(), win)) {
        held += 1;
      } else {
        held = 0;
        win.focus();
      }
      if (held >= 3 || hs.timer.secondsSinceEpoch() > deadline) timer.stop();
    });
  }

  const frame = space.screen?.frame;
  if (PaperWM.centerMouse && frame) {
    hs.mouse.setAbsolutePosition(frame.x + frame.w / 2, frame.y + frame.h / 2);
  }
}

// Switch to the nth space, counting from 1
Space.switchToSpace = function (n) {
  const space = allSpaces()[n - 1];
  const screen = space?.screen;
  if (!space || !screen) return;
  return focusSpace(space, PaperWM.windows.getFirstVisibleWindow(space.id, screen.frame));
};

// Switch to the next (1) or previous (-1) space, wrapping around
Space.incrementSpace = function (step) {
  const spaces = allSpaces();
  const current = hs.screen.focusedSpace();
  const index = spaces.findIndex((space) => same(space, current));
  if (index < 0) return;
  return Space.switchToSpace(((index + step + spaces.length) % spaces.length) + 1);
};

// Move a window to the space showing on another screen, retiling the space it
// left and the one it lands on. Untiled windows stay untiled, unless `tile`.
Space.moveWindowToScreen = function (win, screen, { tile = false, then = () => {} } = {}) {
  const target = screen.currentSpace;
  const wasTiled = PaperWM.state.isTiled(win.id);
  if (wasTiled) PaperWM.floating.toggle(win); // untile, retile the old space

  win.moveToScreen(screen, { ensureInBounds: true, duration: 0 });
  if (!wasTiled && !tile) return then();

  // Tile it once macOS reports it on its new space. If that takes too long,
  // tile it wherever it ended up rather than leaving it floating.
  const deadline = hs.timer.secondsSinceEpoch() + 1;
  hs.timer.waitUntil(
    () => spaceOf(win) === target?.id || hs.timer.secondsSinceEpoch() > deadline,
    () => {
      if (PaperWM.floating.isFloating(win)) PaperWM.floating.toggle(win);
      then();
    },
    0.05,
  );
};

// Move the focused window to the nth space, counting from 1
Space.moveWindowToSpace = function (n) {
  const win = hs.window.focusedWindow();
  const space = allSpaces()[n - 1];
  if (!win || !space || space.type !== "desktop" || spaceOf(win) === space.id) return;

  if (!space.screen || !space.isCurrent) {
    hs.ui.alert("macOS doesn't allow moving windows to a hidden space").duration(2).show();
    return;
  }
  Space.moveWindowToScreen(win, space.screen, { tile: true, then: () => focusSpace(space, win) });
};
