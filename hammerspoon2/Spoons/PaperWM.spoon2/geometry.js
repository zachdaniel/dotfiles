"use strict";

// A rect with the x2/y2/center fields of Hammerspoon 1's hs.geometry, which
// HSRect doesn't have. As in v1, setting x2 or y2 resizes the rect.
class Rect {
  constructor(x, y, w, h) {
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
  }

  static from(rect) { return new Rect(rect.x, rect.y, rect.w, rect.h); }

  get x2() { return this.x + this.w; }
  set x2(value) { this.w = Math.max(0, value - this.x); }
  get y2() { return this.y + this.h; }
  set y2(value) { this.h = Math.max(0, value - this.y); }
  get centerX() { return this.x + this.w / 2; }
  get centerY() { return this.y + this.h / 2; }

  equals(other) {
    return this.x === other.x && this.y === other.y && this.w === other.w && this.h === other.h;
  }
}

const lastFrames = new Map(); // window id -> the last frame that could be read

// A window's frame, or while it's animating, the frame it's animating to. Falls
// back to the last known frame when the app doesn't answer.
function frameOf(win) {
  const frame = win.frame;
  if (frame) lastFrames.set(win.id, Rect.from(frame));
  const last = lastFrames.get(win.id);
  return last ? Rect.from(last) : new Rect(0, 0, 0, 0);
}

function forgetFrame(id) { lastFrames.delete(id); }

// Animates over hs.window.animationDuration unless given a duration
function setFrame(win, rect, duration = hs.window.animationDuration) {
  const { floor } = Math;
  win.moveAndResize(new HSRect(floor(rect.x), floor(rect.y), floor(rect.w), floor(rect.h)), duration);
}

// Compare windows and spaces with this, never ===: they're wrapper objects
function same(a, b) { return !!a && !!b && a.id === b.id; }

// The id of the space a window is on, or undefined
function spaceOf(win) { return win.spaces[0]?.id; }

module.exports = { Rect, frameOf, forgetFrame, setFrame, same, spaceOf };
