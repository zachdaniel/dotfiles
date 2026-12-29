"use strict";

const State = module.exports = {
  floating: new Set(),     // ids of floating windows
  prevFocusedWindow: null,
  pendingWindow: null,     // a new window that isn't on a space yet
};

let PaperWM;
let columnsBySpace = new Map(); // space id -> columns, each an array of windows
let indexes = new Map();        // window id -> { space, col, row }
let watchers = new Map();       // window id -> { win, element }, element is null while stopped
let watching = false;

State.init = function (paperwm) { PaperWM = paperwm; };

State.clear = function () {
  columnsBySpace = new Map();
  indexes = new Map();
  watchers = new Map();
  State.floating.clear();
  State.prevFocusedWindow = null;
  State.pendingWindow = null;
};

// The columns of a space. Call update() after changing them.
State.columns = function (space) { return columnsBySpace.get(space) ?? []; };

State.windowAt = function (space, col, row) { return State.columns(space)[col]?.[row]; };

// Store a space's columns, dropping empty ones, and reindex its windows
State.update = function (space, columns) {
  columns = columns.filter((column) => column.length > 0);
  if (columns.length > 0) columnsBySpace.set(space, columns);
  else columnsBySpace.delete(space);
  columns.forEach((column, col) => column.forEach((win, row) => indexes.set(win.id, { space, col, row })));
};

State.indexOf = function (win) { return indexes.get(win.id); };
State.removeIndex = function (win) { indexes.delete(win.id); };
State.isTiled = function (id) { return indexes.has(id); };

// Watchers retile a window's space when something else moves or resizes it.
// They're stopped around PaperWM's own moves.
State.watch = function (win) {
  watchers.set(win.id, { win, element: null, listener: () => PaperWM.events.handle(win, "windowMoved") });
  State.startWatcher(win.id);
};

State.unwatch = function (id) {
  State.stopWatcher(id);
  watchers.delete(id);
};

const MOVED = ["AXWindowMoved", "AXWindowResized"];

State.startWatcher = function (id) {
  const watcher = watchers.get(id);
  if (!watching || !watcher || watcher.element) return;
  const element = watcher.win.axElement();
  try {
    hs.ax.on(element, MOVED, watcher.listener);
    watcher.element = element;
  } catch (err) {
    console.warn(`PaperWM: can't watch window ${id}: ${err.message}`);
  }
};

State.stopWatcher = function (id) {
  const watcher = watchers.get(id);
  if (!watcher?.element) return;
  hs.ax.off(watcher.element, MOVED, watcher.listener);
  watcher.element = null;
};

State.startWatching = function () { watching = true; };

// Watchers stay stopped until startWatching(), even if a move in progress tries
// to restart its own
State.stopWatching = function () {
  watching = false;
  for (const id of watchers.keys()) State.stopWatcher(id);
};

State.dump = function () {
  const describe = (win) => win && `${win.id} ${win.application?.name}: ${win.title}`;
  console.log(JSON.stringify({
    spaces: Object.fromEntries([...columnsBySpace].map(([space, columns]) =>
      [space, columns.map((column) => column.map(describe))])),
    floating: [...State.floating],
    prevFocusedWindow: describe(State.prevFocusedWindow),
    pendingWindow: describe(State.pendingWindow),
  }, null, 2));
};
