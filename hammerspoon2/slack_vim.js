"use strict";

// Vim-style keys for Slack, layered on Slack's own keyboard navigation.
// Port of ../hammerspoon/slack_vim.lua.
//
// Slack already has a modal "focused message" mode: arrows move between
// messages, → / ← go into / out of a thread, and single letters act on the
// focused message (R react, T thread, P pin, F forward, ...). This only
// translates vim keys into the keys Slack already understands, and only while
// focus is not in a text field, so typing is never affected.
//
// Getting into normal mode: ↑ in an empty composer focuses the last message.
// Slack's default is to edit your last message instead; change that in
// Preferences > Accessibility. F6 also cycles sidebar / messages / composer.
//
// Electron apps expose almost nothing to accessibility until asked, so
// AXManualAccessibility is set on Slack whenever it activates. Without it the
// focused element is always null and every key passes through.

const SLACK = "com.tinyspeck.slackmacgap";
const TEXT_ROLES = ["AXTextArea", "AXTextField", "AXComboBox", "AXSearchField"];

// [modifiers + key] -> keystroke Slack understands. `switch` marks keys that
// open another conversation: Slack focuses its composer when that happens, so
// focus is put back on the messages afterwards.
const MAPPINGS = {
  "j": { mods: [], key: "down", down: true },
  "k": { mods: [], key: "up" },
  "h": { mods: [], key: "left" },   // out of a thread
  "l": { mods: [], key: "right" },  // into a message's thread
  "shift+g": { mods: [], key: "end", down: true },
  "ctrl+d": { mods: [], key: "pagedown", down: true },
  "ctrl+u": { mods: [], key: "pageup" },
  "shift+h": { mods: ["cmd"], key: "[", switch: true },             // history back
  "shift+l": { mods: ["cmd"], key: "]", switch: true },             // history forward
  "shift+j": { mods: ["alt", "shift"], key: "down", switch: true }, // next unread conversation
  "shift+k": { mods: ["alt", "shift"], key: "up", switch: true },   // previous unread conversation
  "/": { mods: ["cmd"], key: "k" },                                 // jump to conversation
};

// Unlike v1, a tap can't return replacement events. These go through the tap
// again, which ignores them: none of them is a key in MAPPINGS.
function send(mods, key) {
  hs.eventtap.makeKeyEvent(key, true, mods)?.post();
  hs.eventtap.makeKeyEvent(key, false, mods)?.post();
}

let slack = null; // Slack's application element, refreshed on activate

// Don't let a hung Slack hold up the keyboard. The timeout is global in v2, so
// it's only lowered for the call.
function quickly(fn) {
  const timeout = hs.accessibilityTimeout;
  hs.accessibilityTimeout = 0.15;
  try {
    return fn();
  } finally {
    hs.accessibilityTimeout = timeout;
  }
}

function enableAccessibility(app) {
  slack = app.axElement();
  try {
    quickly(() => slack?.setAttributeValue("AXManualAccessibility", true));
  } catch (err) {
    // Electron can report an error even when this worked
    console.debug(`slack_vim: AXManualAccessibility: ${err.message}`);
  }
}

function focusedElement() {
  return quickly(() => slack?.attributeValue("AXFocusedUIElement")) ?? null;
}

// Fail open: if accessibility can't tell us where focus is, assume typing.
function isTyping() {
  const el = focusedElement();
  const role = el?.role;
  return !el || !role || TEXT_ROLES.includes(role) || el.subrole === "AXSearchField";
}

function isEmptyComposer(el) {
  return el?.role === "AXTextArea" && String(el.value ?? "").trim() === "";
}

// Call `check` until it returns true or time runs out
function poll(interval, timeout, check) {
  const deadline = hs.timer.secondsSinceEpoch() + timeout;
  const timer = hs.timer.doEvery(interval, () => {
    if (check() || hs.timer.secondsSinceEpoch() > deadline) timer.stop();
  });
  return timer;
}

// After a conversation switch, wait for Slack to focus the new composer, then
// press ↑ to focus the last message instead (needs Slack's "↑ in an empty
// message field moves focus to the last message" preference). A composer with
// a draft keeps focus. Views without a composer just time out.
let backToMessages = null;
function returnToMessagesAfterSwitch() {
  backToMessages?.stop();
  backToMessages = poll(0.05, 1.5, () => {
    const el = focusedElement();
    if (el?.role !== "AXTextArea") return false;
    if (isEmptyComposer(el)) send([], "up");
    return true;
  });
}

// Moving down past the last message puts Slack's focus in the composer (in a
// thread the reply box is literally the list's last row). Message lists are
// AXLists of `c-virtual_list__item` rows, and message rows have a
// `c-message_kit__*` child.
const classesOf = (el) => el.attributeValue("AXDOMClassList") ?? [];
const isRow = (el) => classesOf(el).includes("c-virtual_list__item");

function isMessageRow(row) {
  const child = row.childAtIndex(0);
  return child !== null && classesOf(child).some((c) => c.startsWith("c-message_kit"));
}

// The nearest element that passes `test`, from `el` up through `limit` elements
function closest(el, limit, test) {
  for (let i = 0; el && i < limit; i++, el = el.parent) {
    if (test(el)) return el;
  }
  return null;
}

// Whether a message row follows the focused one, or null when focus isn't on a
// recognisable row
function messageFollows(el) {
  const row = closest(el, 9, isRow);
  const rows = row?.parent?.children() ?? [];
  const index = rows.findIndex((r) => r.isEqualToElement(row));
  return index < 0 ? null : rows.slice(index + 1).some(isMessageRow);
}

function inThreadPane(el) {
  return closest(el, 20, (e) => classesOf(e).includes("p-threads_flexpane")) !== null;
}

// Fallback when the row structure isn't recognised: remember the focused
// element, and if focus lands in a text field put it back there (or press ↑
// from an empty composer if that doesn't take).
let stayInMessages = null;
function keepOutOfComposer(previous) {
  stayInMessages?.stop();
  stayInMessages = poll(0.03, 0.4, () => {
    if (!TEXT_ROLES.includes(focusedElement()?.role ?? "")) return false;
    previous.isFocused = true;
    hs.timer.doAfter(0.1, () => { if (isEmptyComposer(focusedElement())) send([], "up"); });
    return true;
  });
}

// `i`: focus the composer of the frontmost Slack window. Slack's tree is big,
// so search it breadth first in slices of 10ms.
let composerSearch = null;
function focusComposer() {
  composerSearch?.stop();
  const root = hs.window.focusedWindow()?.axElement();
  if (!root) return;
  const queue = [root];
  let next = 0;
  composerSearch = poll(0.001, 5, () => {
    const pauseAt = hs.timer.secondsSinceEpoch() + 0.01;
    while (next < queue.length && hs.timer.secondsSinceEpoch() < pauseAt) {
      const el = queue[next++];
      if (el.role === "AXTextArea" && classesOf(el).includes("ql-editor")) {
        el.isFocused = true;
        return true;
      }
      queue.push(...el.children());
    }
    return next >= queue.length;
  });
}

let keyNames = hs.keycodes.names;
hs.keycodes.on("change", () => { keyNames = hs.keycodes.names; });

function chord(event) {
  const flags = event.flags;
  if (flags.includes("cmd") || flags.includes("alt") || flags.includes("fn")) return null;
  const name = keyNames[event.keyCode];
  if (!name) return null;
  return (flags.includes("ctrl") ? "ctrl+" : "") + (flags.includes("shift") ? "shift+" : "") + name;
}

let pendingG = null; // timer while waiting for the second g of gg
function clearPendingG() {
  const wasPending = pendingG !== null;
  pendingG?.stop();
  pendingG = null;
  return wasPending;
}

function onKeyDown(event) {
  const { consume, emit } = hs.eventtap;
  const c = chord(event);
  if (c === null) return emit;

  const map = Object.hasOwn(MAPPINGS, c) ? MAPPINGS[c] : null;
  if (!map && c !== "g" && c !== "i") {
    clearPendingG();
    return emit;
  }
  if (isTyping()) return emit;

  if (c === "g") {
    if (clearPendingG()) send([], "home");
    else pendingG = hs.timer.doAfter(0.6, () => { pendingG = null; });
    return consume;
  }
  clearPendingG();

  if (!map) { // "i"
    focusComposer();
    return consume;
  }

  // Leaving a thread also closes it: ← back to the parent message, then ⌘. to
  // hide the right pane.
  if (c === "h" && inThreadPane(focusedElement())) {
    send([], "left");
    send(["cmd"], ".");
    return consume;
  }

  if (map.switch) returnToMessagesAfterSwitch();
  if (map.down) {
    const previous = focusedElement();
    if (previous) {
      const follows = messageFollows(previous);
      if (follows === false) return consume; // already on the last message
      if (follows === null) keepOutOfComposer(previous);
    }
  }
  send(map.mods, map.key);
  return consume;
}

const tap = hs.eventtap.addWatcher([hs.eventtap.eventTypes.keyDown], onKeyDown);

// Call on every app activation. The tap only runs while Slack is frontmost.
function appActivated(app) {
  if (app?.bundleID === SLACK) {
    enableAccessibility(app);
    if (tap && !tap.isEnabled()) tap.start();
  } else {
    tap?.stop();
    clearPendingG();
  }
}

module.exports = {
  appActivated,
  start: () => appActivated(hs.application.frontmost()),
};
