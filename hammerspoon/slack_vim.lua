-- Vim-style keys for Slack, layered on Slack's own keyboard navigation.
--
-- Slack already has a modal "focused message" mode: arrows move between
-- messages, → / ← go into / out of a thread, and single letters act on the
-- focused message (R react, T thread, P pin, F forward, ...). This only
-- translates vim keys into the keys Slack already understands, and only while
-- focus is not in a text field, so typing is never affected.
--
-- Getting into normal mode: ↑ in an empty composer focuses the last message.
-- Slack's default is to edit your last message instead; change that in
-- Preferences > Accessibility. F6 also cycles sidebar / messages / composer.
--
-- Electron apps expose almost nothing to accessibility until asked, so
-- AXManualAccessibility is set on Slack whenever it activates. Without it the
-- focused element is always nil and every key passes through.

local M = {}

local SLACK = "com.tinyspeck.slackmacgap"

local TEXT_ROLES = {
  AXTextArea = true,
  AXTextField = true,
  AXComboBox = true,
  AXSearchField = true,
}

local key = hs.keycodes.map
local function keys(mods, k)
  return {
    hs.eventtap.event.newKeyEvent(mods, k, true),
    hs.eventtap.event.newKeyEvent(mods, k, false),
  }
end

-- [modifiers .. key] -> keystroke Slack understands. `switch` marks keys that
-- open another conversation: Slack focuses its composer when that happens, so
-- focus is put back on the messages afterwards.
local mappings = {
  ["j"] = { {}, "down", down = true },
  ["k"] = { {}, "up" },
  ["h"] = { {}, "left" },   -- out of a thread
  ["l"] = { {}, "right" },  -- into a message's thread
  ["shift+g"] = { {}, "end", down = true },
  ["ctrl+d"] = { {}, "pagedown", down = true },
  ["ctrl+u"] = { {}, "pageup" },
  ["shift+h"] = { { "cmd" }, "[", switch = true },             -- history back
  ["shift+l"] = { { "cmd" }, "]", switch = true },             -- history forward
  ["shift+j"] = { { "alt", "shift" }, "down", switch = true }, -- next unread conversation
  ["shift+k"] = { { "alt", "shift" }, "up", switch = true },   -- previous unread conversation
  ["/"] = { { "cmd" }, "k" },                -- jump to conversation
}

local slackApp -- hs.axuielement for Slack, refreshed on activate

local function enableAccessibility(app)
  slackApp = hs.axuielement.applicationElement(app)
  if not slackApp then return end
  slackApp:setTimeout(0.15)
  slackApp:setAttributeValue("AXManualAccessibility", true)
end

local function focusedElement()
  if not slackApp then return nil end
  local ok, el = pcall(slackApp.attributeValue, slackApp, "AXFocusedUIElement")
  return ok and el or nil
end

-- Fail open: if accessibility can't tell us where focus is, assume typing.
local function isTyping()
  local el = focusedElement()
  if not el then return true end
  local role = el:attributeValue("AXRole")
  if TEXT_ROLES[role] then return true end
  return el:attributeValue("AXSubrole") == "AXSearchField"
end

-- After a conversation switch, wait for Slack to focus the new composer, then
-- press ↑ to focus the last message instead (needs Slack's "↑ in an empty
-- message field moves focus to the last message" preference). A composer with
-- a draft keeps focus. Views without a composer just time out.
local backToMessages
local function returnToMessagesAfterSwitch()
  if backToMessages then backToMessages:stop() end
  local deadline = hs.timer.secondsSinceEpoch() + 1.5
  backToMessages = hs.timer.doEvery(0.05, function()
    local el = focusedElement()
    if el and el:attributeValue("AXRole") == "AXTextArea" then
      backToMessages:stop(); backToMessages = nil
      local value = el:attributeValue("AXValue") or ""
      if value:match("^%s*$") then hs.eventtap.keyStroke({}, "up", 0) end
    elseif hs.timer.secondsSinceEpoch() > deadline then
      backToMessages:stop(); backToMessages = nil
    end
  end)
end

-- Moving down past the last message puts Slack's focus in the composer (in a
-- thread the reply box is literally the list's last row). Message lists are
-- AXLists of `c-virtual_list__item` rows, and message rows have a
-- `c-message_kit__*` child. Returns whether a message row follows the focused
-- one, or nil when focus isn't on a recognisable row.
local function hasClass(el, pred)
  for _, c in ipairs(el:attributeValue("AXDOMClassList") or {}) do
    if pred(c) then return true end
  end
  return false
end

local function isRow(el)
  return hasClass(el, function(c) return c == "c-virtual_list__item" end)
end

local function isMessageRow(row)
  local child = (row:attributeValue("AXChildren") or {})[1]
  return child ~= nil and hasClass(child, function(c) return c:find("^c%-message_kit") ~= nil end)
end

local function messageFollows(el)
  local row = el
  for _ = 1, 8 do
    if not row or isRow(row) then break end
    row = row:attributeValue("AXParent")
  end
  if not (row and isRow(row)) then return nil end
  local list = row:attributeValue("AXParent")
  local rows = list and list:attributeValue("AXChildren") or {}
  local seen = false
  for _, r in ipairs(rows) do
    if seen and isMessageRow(r) then return true end
    if r == row then seen = true end
  end
  if seen then return false end
  return nil
end

-- Whether focus is inside the thread side pane.
local function inThreadPane(el)
  for _ = 1, 20 do
    if not el then return false end
    if hasClass(el, function(c) return c == "p-threads_flexpane" end) then return true end
    el = el:attributeValue("AXParent")
  end
  return false
end

-- Fallback when the row structure isn't recognised: remember the focused
-- element, and if focus lands in a text field put it back there (or press ↑
-- from an empty composer if that doesn't take).
local stayInMessages
local function keepOutOfComposer(previous)
  if stayInMessages then stayInMessages:stop() end
  local deadline = hs.timer.secondsSinceEpoch() + 0.4
  stayInMessages = hs.timer.doEvery(0.03, function()
    local el = focusedElement()
    if el and TEXT_ROLES[el:attributeValue("AXRole")] then
      stayInMessages:stop(); stayInMessages = nil
      previous:setAttributeValue("AXFocused", true)
      hs.timer.doAfter(0.1, function()
        local now = focusedElement()
        if now and now:attributeValue("AXRole") == "AXTextArea"
          and (now:attributeValue("AXValue") or ""):match("^%s*$") then
          hs.eventtap.keyStroke({}, "up", 0)
        end
      end)
    elseif hs.timer.secondsSinceEpoch() > deadline then
      stayInMessages:stop(); stayInMessages = nil
    end
  end)
end

-- `i`: focus the composer of the frontmost Slack window.
local function focusComposer()
  local win = hs.window.focusedWindow()
  if not win then return end
  local winEl = hs.axuielement.windowElement(win)
  winEl:elementSearch(function(_, results)
    if #results > 0 then results[1]:setAttributeValue("AXFocused", true) end
  end, function(el)
    if el:attributeValue("AXRole") ~= "AXTextArea" then return false end
    local classes = el:attributeValue("AXDOMClassList") or {}
    for _, c in ipairs(classes) do
      if c == "ql-editor" then return true end
    end
    return false
  end, { count = 1 })
end

local function chord(event)
  local flags = event:getFlags()
  if flags.cmd or flags.alt or flags.fn then return nil end
  local name = key[event:getKeyCode()]
  if not name then return nil end
  local prefix = (flags.ctrl and "ctrl+" or "") .. (flags.shift and "shift+" or "")
  return prefix .. name
end

local pendingG -- timer while waiting for the second g of gg

local tap = hs.eventtap.new({ hs.eventtap.event.types.keyDown }, function(event)
  local c = chord(event)
  if not c then return false end

  local map = mappings[c]
  local isG, isI = c == "g", c == "i"
  if not (map or isG or isI) then
    if pendingG then pendingG:stop(); pendingG = nil end
    return false
  end

  if isTyping() then return false end

  if isG then
    if pendingG then
      pendingG:stop(); pendingG = nil
      return true, keys({}, "home")
    end
    pendingG = hs.timer.doAfter(0.6, function() pendingG = nil end)
    return true
  end
  if pendingG then pendingG:stop(); pendingG = nil end

  if isI then
    focusComposer()
    return true
  end

  -- Leaving a thread also closes it: ← back to the parent message, then ⌘. to
  -- hide the right pane.
  if c == "h" and inThreadPane(focusedElement()) then
    local events = keys({}, "left")
    for _, e in ipairs(keys({ "cmd" }, ".")) do table.insert(events, e) end
    return true, events
  end

  if map.switch then returnToMessagesAfterSwitch() end
  if map.down then
    local previous = focusedElement()
    if previous then
      local follows = messageFollows(previous)
      if follows == false then return true end -- already on the last message
      if follows == nil then keepOutOfComposer(previous) end
    end
  end
  return true, keys(map[1], map[2])
end)

local function update(app)
  app = app or hs.application.frontmostApplication()
  if app and app:bundleID() == SLACK then
    enableAccessibility(app)
    if not tap:isEnabled() then tap:start() end
  elseif tap:isEnabled() then
    tap:stop()
    if pendingG then pendingG:stop(); pendingG = nil end
  end
end

-- Call from an hs.application.watcher on every activation.
function M.appActivated(app) update(app) end

function M.start() update() end

M.tap = tap -- keep a reference so it isn't garbage collected
return M
