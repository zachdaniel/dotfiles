"use strict";

const { frameOf, spaceOf } = require("./geometry.js");

const Tiling = module.exports = {};
let PaperWM;

Tiling.init = function (paperwm) { PaperWM = paperwm; };

// Tile a column of windows from the top of `bounds` down, and return its width.
//   bounds: { x or x2, y, y2 }, the column's left or right edge and vertical limits
//   h: height for every window, omit to keep their own
//   w: width of the column, omit to use the first window's
//   id, idHeight: a window to give a different height
Tiling.tileColumn = function (column, bounds, { h, w, id, idHeight } = {}) {
  const { moveWindow, getGap } = PaperWM.windows;
  let y = bounds.y;
  let frame;
  for (const win of column) {
    frame = frameOf(win);
    w ??= frame.w;
    frame.x = bounds.x ?? bounds.x2 - w;
    if (h !== undefined) frame.h = win.id === id ? idHeight : h;
    frame.y = y;
    frame.w = w;
    frame.y2 = Math.min(frame.y2, bounds.y2); // don't overflow the bottom
    moveWindow(win, frame);
    y = Math.min(frame.y2 + getGap("bottom"), bounds.y2);
  }
  // expand the last window to the bottom
  if (frame.y2 !== bounds.y2) {
    frame.y2 = bounds.y2;
    moveWindow(column[column.length - 1], frame);
  }
  return w;
};

// Tile every column in a space, working outwards from the focused window, or
// the first visible one if focus is elsewhere
Tiling.tileSpace = function (spaceID) {
  const { state, windows, floating } = PaperWM;
  const space = spaceID === undefined ? null : hs.screen.spaceForID(spaceID);
  const screen = space?.type === "desktop" ? space.screen : null;
  if (!screen) {
    console.debug(`PaperWM: can't tile space ${spaceID}`);
    return;
  }

  const focused = hs.window.focusedWindow();
  const anchor = focused && !floating.isFloating(focused) && spaceOf(focused) === spaceID
    ? focused
    : windows.getFirstVisibleWindow(spaceID, screen.frame);
  if (!anchor) return;

  const index = state.indexOf(anchor);
  if (!index) {
    windows.refreshWindows(); // tiles the space again if this finds the window
    return;
  }

  const screenFrame = screen.frame;
  const leftMargin = screenFrame.x + PaperWM.screenMargin;
  const rightMargin = screenFrame.x + screenFrame.w - PaperWM.screenMargin;
  const canvas = windows.getCanvas(screen);

  // make sure the anchor window is on screen
  const frame = frameOf(anchor);
  frame.x = Math.max(frame.x, canvas.x);
  frame.w = Math.min(frame.w, canvas.w);
  frame.h = Math.min(frame.h, canvas.h);
  if (frame.x2 > canvas.x2) frame.x = canvas.x2 - frame.w;

  const columns = state.columns(spaceID);
  const column = columns[index.col];
  if (!column) return;

  const { y, y2 } = canvas;
  if (column.length === 1) {
    frame.y = y;
    frame.h = canvas.h;
    windows.moveWindow(anchor, frame);
  } else {
    // the anchor keeps its height, the others share what's left
    const others = column.length - 1;
    const left = canvas.h - frame.h - others * windows.getGap("bottom");
    const h = Math.floor(Math.max(0, left) / others);
    Tiling.tileColumn(column, { x: frame.x, y, y2 }, { h, w: frame.w, id: anchor.id, idHeight: frame.h });
  }

  let x = frame.x2 + windows.getGap("right");
  for (const right of columns.slice(index.col + 1)) {
    x += Tiling.tileColumn(right, { x: Math.min(x, rightMargin), y, y2 }) + windows.getGap("right");
  }

  let x2 = frame.x - windows.getGap("left");
  for (const left of columns.slice(0, index.col).reverse()) {
    x2 -= Tiling.tileColumn(left, { x2: Math.max(x2, leftMargin), y, y2 }) + windows.getGap("left");
  }
};
