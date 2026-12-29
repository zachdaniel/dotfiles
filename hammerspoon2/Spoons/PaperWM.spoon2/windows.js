"use strict";

const { Rect, frameOf, setFrame, same, spaceOf } = require("./geometry.js");

const Direction = {
  LEFT: "left",
  RIGHT: "right",
  UP: "up",
  DOWN: "down",
  NEXT: "next",
  PREVIOUS: "previous",
};

const Windows = module.exports = { Direction };
let PaperWM;

Windows.init = function (paperwm) { PaperWM = paperwm; };

const sideways = (direction) => direction === Direction.LEFT || direction === Direction.RIGHT;
const step = (direction) =>
  direction === Direction.LEFT || direction === Direction.UP || direction === Direction.PREVIOUS ? -1 : 1;

Windows.getGap = function (side) {
  const gap = PaperWM.windowGap;
  return typeof gap === "number" ? gap : gap?.[side] ?? 8;
};

// The part of a screen to tile windows in
Windows.getCanvas = function (screen) {
  const { x, y, w, h } = screen.frame;
  const { getGap } = Windows;
  return new Rect(
    x + getGap("left"),
    y + getGap("top"),
    w - (getGap("left") + getGap("right")),
    h - (getGap("top") + getGap("bottom")),
  );
};

// The window nearest the left edge of the screen: fully past it if there is
// one, otherwise the one overhanging it least
Windows.getFirstVisibleWindow = function (space, screenFrame) {
  let onScreen = null, offScreen = null;
  let onDistance = Infinity, offDistance = -Infinity;
  for (const [win] of PaperWM.state.columns(space)) {
    const distance = frameOf(win).x - screenFrame.x;
    if (distance >= 0 && distance < onDistance) {
      onDistance = distance;
      onScreen = win;
    } else if (distance < 0 && distance > offDistance) {
      offDistance = distance;
      offScreen = win;
    }
  }
  return onScreen ?? offScreen;
};

// Tile every window that should be tiled and isn't, and move windows that have
// changed space
Windows.refreshWindows = function () {
  const { state, floating, tiling } = PaperWM;
  const retile = new Set();
  for (const win of PaperWM.windowFilter.windows()) {
    if (floating.isFloating(win)) continue;
    const index = state.indexOf(win);
    if (index) {
      if (index.space === spaceOf(win)) continue;
      Windows.removeWindow(win, true);
    }
    const space = Windows.addWindow(win);
    if (space !== undefined) retile.add(space);
  }
  for (const space of retile) tiling.tileSpace(space);
};

// Whether a window's zoom button is enabled
function isMaximizable(win) {
  return win.axElement().attributeValue("AXZoomButton")?.isEnabled === true;
}

// Tabs in Finder, Terminal and most other Apple apps are separate windows.
// Other apps (and Safari) keep theirs inside one window, which tiles fine.
function hasWindowTabs(win) {
  const bundleID = win.application?.bundleID ?? "";
  if (!bundleID.startsWith("com.apple") || bundleID.startsWith("com.apple.Safari")) return false;
  const tabGroup = win.axElement().children().find((child) => child.role === "AXTabGroup");
  return (tabGroup?.attributeValue("AXTabs") ?? []).length > 1;
}

// Start tiling a window. Returns the space it's on, or undefined if it wasn't added.
Windows.addWindow = function (win) {
  const { state } = PaperWM;
  if (hasWindowTabs(win)) {
    hs.notify.show("PaperWM", "Windows with tabs are not supported!");
    return;
  }
  if (!PaperWM.alwaysTile.includes(win.application?.bundleID) && !isMaximizable(win)) return;
  if (state.indexOf(win)) return;
  const space = spaceOf(win);
  if (space === undefined) return;

  const columns = state.columns(space);
  let col = 0;
  const previous = state.prevFocusedWindow;
  const previousIndex = previous && state.indexOf(previous);
  if (previousIndex?.space === space && !same(previous, win)) {
    // A new window's focus event comes later, so this is the window that was
    // focused before it opened
    col = previousIndex.col + 1;
  } else {
    const x = frameOf(win).centerX;
    col = columns.findIndex(([first]) => x < frameOf(first).centerX);
    if (col < 0) col = columns.length;
  }

  const screen = PaperWM.defaultWidth && hs.screen.spaceForID(space)?.screen;
  if (screen) {
    const frame = frameOf(win);
    frame.w = Math.floor((Windows.getCanvas(screen).w - Windows.getGap("right")) * PaperWM.defaultWidth);
    setFrame(win, frame);
  }

  state.update(space, columns.toSpliced(col, 0, [win]));
  state.watch(win);
  return space;
};

// Stop tiling a window. Returns the space it was on, or undefined if it wasn't tiled.
Windows.removeWindow = function (win, skipFocus = false) {
  const { state } = PaperWM;
  const index = state.indexOf(win);
  if (!index) return;
  state.removeIndex(win);

  if (!skipFocus) {
    // focus a neighbour
    const { DOWN, UP, LEFT, RIGHT } = Direction;
    [DOWN, UP, LEFT, RIGHT].some((direction) => Windows.focusWindow(direction, index));
  }

  state.update(index.space, state.columns(index.space).map((column) => column.filter((w) => !same(w, win))));
  state.unwatch(win.id);
  if (same(state.prevFocusedWindow, win)) state.prevFocusedWindow = null;
  return index.space;
};

// Focus the window next to the focused one, or next to `index`. Returns it, if
// there is one.
Windows.focusWindow = function (direction, index) {
  const { state } = PaperWM;
  if (!index) {
    const focused = hs.window.focusedWindow();
    index = focused && state.indexOf(focused);
  }
  if (!index) return;

  const { space, col, row } = index;
  const by = step(direction);
  let target;
  if (sideways(direction)) {
    // the same row in the next column, or its nearest one above
    for (let r = row; r >= 0 && !target; r--) target = state.windowAt(space, col + by, r);
  } else {
    target = state.windowAt(space, col, row + by);
    if (!target && (direction === Direction.NEXT || direction === Direction.PREVIOUS)) {
      target = state.columns(space)[col + by]?.at(by > 0 ? 0 : -1);
    }
  }
  if (!target) return;

  target.focus();
  // macOS sometimes gives focus to another window straight afterwards
  hs.timer.doAfter(hs.window.animationDuration, () => {
    if (!same(hs.window.focusedWindow(), target)) target.focus();
  });
  return target;
};

// Focus the nth window on the main screen, counting from 1
Windows.focusWindowAt = function (n) {
  const space = hs.screen.main()?.currentSpace;
  if (space) PaperWM.state.columns(space.id).flat()[n - 1]?.focus();
};

// The focused window and its index, if it's tiled
function focusedTile() {
  const win = hs.window.focusedWindow();
  const index = win && PaperWM.state.indexOf(win);
  return win && index ? { win, ...index } : null;
}

// Swap the focused window's column with the next one, or swap the focused
// window with the next one in its column
Windows.swapWindows = function (direction) {
  const { state, tiling } = PaperWM;
  const focused = focusedTile();
  if (!focused) return;
  const { win, space, col, row } = focused;
  const columns = [...state.columns(space)];

  if (sideways(direction)) {
    const to = col + step(direction);
    if (!columns[to]) return;
    // the layout is anchored on the focused window, so move it first
    const frame = frameOf(win);
    frame.x = frameOf(columns[to][0]).x;
    Windows.moveWindow(win, frame);
    [columns[col], columns[to]] = [columns[to], columns[col]];
  } else {
    const to = row + step(direction);
    const column = [...columns[col]];
    if (!column[to]) return;
    [column[row], column[to]] = [column[to], column[row]];
    columns[col] = column;
  }

  state.update(space, columns);
  tiling.tileSpace(space);
};

// Apply a new frame to the focused window, then tile around it
function reshapeFocused(change) {
  const win = hs.window.focusedWindow();
  const screen = win?.screen;
  if (!win || !screen) return;
  const frame = frameOf(win);
  change(frame, Windows.getCanvas(screen), win, screen);
  Windows.moveWindow(win, frame);
  PaperWM.tiling.tileSpace(spaceOf(win));
}

// Center the focused window horizontally
Windows.centerWindow = function () {
  reshapeFocused((frame, _canvas, _win, screen) => {
    const { x, w } = screen.frame;
    frame.x = x + Math.floor(w / 2) - Math.floor(frame.w / 2);
  });
};

// Make the focused window as wide as the screen, or restore its previous width
const previousWidths = new Map();
Windows.toggleFullWidth = function () {
  reshapeFocused((frame, canvas, win) => {
    const width = previousWidths.get(win.id);
    if (width !== undefined) {
      frame.x = canvas.x + (canvas.w - width) / 2;
      frame.w = width;
      previousWidths.delete(win.id);
    } else {
      previousWidths.set(win.id, frame.w);
      frame.x = canvas.x;
      frame.w = canvas.w;
    }
  });
};

// Resize the focused window to the next larger (order 1) or smaller (-1) of
// PaperWM.windowRatios, wrapping around. dimension is "w" or "h".
Windows.cycleWindowSize = function (dimension, order) {
  const { getGap } = Windows;
  const gap = dimension === "w"
    ? (getGap("left") + getGap("right")) / 2
    : (getGap("top") + getGap("bottom")) / 2;

  reshapeFocused((frame, canvas) => {
    const sizes = PaperWM.windowRatios.map((ratio) => ratio * (canvas[dimension] + gap) - gap);
    const size = order > 0
      ? sizes.find((s) => s > frame[dimension] + 10) ?? sizes[0]
      : sizes.findLast((s) => s < frame[dimension] - 10) ?? sizes[sizes.length - 1];

    if (dimension === "w") {
      frame.x += Math.floor((frame.w - size) / 2);
      frame.w = size;
    } else {
      frame.y = Math.max(canvas.y, frame.y + Math.floor((frame.h - size) / 2));
      frame.h = size;
      frame.y -= Math.max(0, frame.y2 - canvas.y2);
    }
  });
};

// Resize the focused window by `scale` tenths of the screen. dimension is "w" or "h".
Windows.increaseWindowSize = function (dimension, scale) {
  reshapeFocused((frame, canvas) => {
    const change = canvas[dimension] * 0.1 * scale;
    frame[dimension] = Math.max(0, change, Math.min(canvas[dimension], frame[dimension] + change));
    if (dimension === "h") frame.y -= Math.max(0, frame.y2 - canvas.y2);
  });
};

// Give every window in a column the same height
function tileColumnEqually(column) {
  const screen = column[0].screen;
  if (!screen) return;
  const canvas = Windows.getCanvas(screen);
  const gaps = (column.length - 1) * Windows.getGap("bottom");
  const h = Math.floor(Math.max(0, canvas.h - gaps) / column.length);
  PaperWM.tiling.tileColumn(column, { x: frameOf(column[0]).x, y: canvas.y, y2: canvas.y2 }, { h });
}

// Move the focused window to the bottom of the column to its left
Windows.slurpWindow = function () {
  const { state, tiling } = PaperWM;
  const focused = focusedTile();
  if (!focused || focused.col === 0) return;
  const { win, space, col, row } = focused;

  const columns = [...state.columns(space)];
  columns[col] = columns[col].toSpliced(row, 1);
  columns[col - 1] = [...columns[col - 1], win];
  state.update(space, columns);

  tileColumnEqually(state.columns(space)[col - 1]);
  tiling.tileSpace(space);
};

// Move the focused window out of its column into a new one to the right
Windows.barfWindow = function () {
  const { state, tiling } = PaperWM;
  const focused = focusedTile();
  if (!focused) return;
  const { win, space, col, row } = focused;

  const columns = state.columns(space);
  if (columns[col].length === 1) return;
  state.update(space, columns.toSpliced(col, 1, columns[col].toSpliced(row, 1), [win]));

  const frame = frameOf(win);
  frame.x = frame.x2 + Windows.getGap("right");
  Windows.moveWindow(win, frame);

  tileColumnEqually(state.columns(space)[col]);
  tiling.tileSpace(space);
};

// Some windows won't take the height their column gives them: below ~900px
// wide, Slack's huddle window picks its own. It would shrink back, PaperWM would
// see the resize and retile, and the window would jitter. Once a window has
// refused the same height twice, stop asking it for more height than it has (at
// the same width) and leave it at the top of its slot. A width change asks for
// the full slot again. Small shortfalls (terminals snapping to whole rows) are
// left alone.
const constrained = new Set();
const lastGrow = new Map(); // window id -> the last { w, h } that asked for more height

function refusesHeight(win, frame) {
  if (constrained.has(win.id)) return true;
  const current = frameOf(win);
  if (frame.h - current.h <= 50) return false;

  const last = lastGrow.get(win.id);
  const actual = win.axElement().frame;
  const animating = !actual || !current.equals(actual);
  if (!animating && last && last.w === frame.w && last.h === frame.h && current.w === frame.w) {
    constrained.add(win.id);
    return true;
  }
  lastGrow.set(win.id, { w: frame.w, h: frame.h });
  return false;
}

// Move a window without its watcher noticing. This changes the window's frame
// right away as far as frameOf() is concerned: callers read it back.
Windows.moveWindow = function (win, frame) {
  const { state } = PaperWM;
  const id = win.id;
  let duration = hs.window.animationDuration;
  let settle = duration + 0.02;

  if (refusesHeight(win, frame)) {
    const current = frameOf(win);
    if (current.w === frame.w && current.h < frame.h) {
      frame = new Rect(frame.x, frame.y, frame.w, current.h);
    }
    // animating Slack's huddle across the strip makes Slack grow it mid-move
    duration = 0;
    settle = 0.1;
  }
  if (frameOf(win).equals(frame)) return;

  state.stopWatcher(id);
  setFrame(win, frame, duration);
  hs.timer.doAfter(settle, () => state.startWatcher(id));
};

// Shrink and move a window so all of it is on its screen
Windows.fitOnScreen = function (win) {
  const frame = win.frame;
  const screen = win.screen;
  if (frame && screen) setFrame(win, frame.fit(screen.frame));
};
