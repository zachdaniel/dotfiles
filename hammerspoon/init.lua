-- Load SpoonInstall
hs.loadSpoon("SpoonInstall")

-- Set log level
-- hs.logger.defaultLogLevel = "verbose"

-- Configure repositories and update them
-- spoon.SpoonInstall:asyncUpdateAllRepos()
hs.allowAppleScript(true);

-- Load and configure PaperWM
PaperWM = hs.loadSpoon("PaperWM")
PaperWM.default_width = 0.5
PaperWM.swipe_fingers = 4
PaperWM.swipe_gain = 2.0

-- Exclude Stickies from tiling so its windows float
PaperWM.window_filter = PaperWM.window_filter:setAppFilter("Stickies", false)

-- Rex (build ~1992+) disables its green zoom/full-screen button, so
-- hs.window:isMaximizable() is false and PaperWM's addWindow skips its windows
-- (they still resize fine). Report Rex windows as maximizable so they tile.
local windowMT = hs.getObjectMetatable("hs.window")
local isMaximizable = windowMT.isMaximizable
windowMT.isMaximizable = function(win)
  local app = win:application()
  if app and app:bundleID() == "com.superlogical.rex" then return true end
  return isMaximizable(win)
end

-- WebKit helper processes ("CleanShot X Web Content", "Safari Web Content
-- (Cached)", "uBO Lite Web Extension", ...) never own windows but stall each
-- accessibility query for the full AX timeout (~1.5s) when hs.window.filter
-- registers them, at startup and again whenever Safari spawns a new one.
-- Treat them as non-GUI.
local isGuiApp = hs.window.filter.isGuiApp
hs.window.filter.isGuiApp = function(appname)
  if appname and (appname:find(" Web Content", 1, true) or appname:sub(-14) == " Web Extension") then
    return false
  end
  return isGuiApp(appname)
end

-- Apps can stop answering accessibility while running with no windows open
-- (seen: Zoom, Notes, Activity Monitor, Xcode's Device Hub). Every AX query to
-- them blocks for the full timeout (~1.5s), and hs.window.filter queries each
-- running app when registering it, then retries windowless ones on timers. That
-- froze Hammerspoon for a minute or more after startup. The window server knows
-- which apps own windows without asking the app, so the filter's query gets a
-- short timeout for apps that own none. A responsive app still answers in
-- milliseconds. A hung one is skipped, and picked up the next time it activates.
local windowOwners, windowOwnersAt = {}, 0
local function ownsWindows(pid)
  local now = hs.timer.secondsSinceEpoch()
  if now - windowOwnersAt > 1 then -- hs.window.list costs ~20ms; registration comes in bursts
    windowOwners, windowOwnersAt = {}, now
    for _, w in ipairs(hs.window.list(true) or {}) do
      if w.kCGWindowLayer == 0 then windowOwners[w.kCGWindowOwnerPID] = true end
    end
  end
  return windowOwners[pid] == true
end

-- Only for window_filter's calls: hs.spaces and PaperWM query the Dock this way,
-- and the Dock owns no normal windows either.
local applicationElement = hs.axuielement.applicationElement
hs.axuielement.applicationElement = function(app)
  local element = applicationElement(app)
  if element and debug.getinfo(2, "S").short_src:find("window_filter", 1, true)
    and not ownsWindows(app:pid()) then
    element:setTimeout(0.2)
  end
  return element
end

-- Keep the window filter (and Hammerspoon's global app watcher) running even
-- while PaperWM is stopped. Otherwise PaperWM:stop() tears the watcher down
-- and PaperWM:start() has to re-register every app, which took 20s+.
PaperWM.window_filter:keepActive()

-- move focused window to the active space on the next screen.
-- PaperWM.space.moveWindowToSpace drags the window in Mission Control (macOS
-- blocks moving windows between spaces directly), which is slow and leaves
-- PaperWM's state out of sync when the drag misses. Moving the frame onto the
-- other display lands it in that display's active space without any of that.
local function moveWindowToNextScreen()
  local win = hs.window.focusedWindow()
  if not win then return end
  local next_screen = win:screen():next()
  local target_space = hs.spaces.activeSpaceOnScreen(next_screen)

  local tiled = PaperWM.state.isTiled(win:id())
  if tiled then PaperWM.floating.toggleFloating(win) end -- untile, retile old space
  win:moveToScreen(next_screen, false, true, 0)
  if not tiled then return end

  -- re-tile once macOS reports the window on its new space. On timeout the
  -- window is re-tiled wherever it ended up rather than left floating.
  local deadline = hs.timer.secondsSinceEpoch() + 1
  hs.timer.waitUntil(function()
    return hs.spaces.windowSpaces(win)[1] == target_space or hs.timer.secondsSinceEpoch() > deadline
  end, function() PaperWM.floating.toggleFloating(win) end, 0.05)
end

-- focus the frontmost window on the next screen
local function focusNextScreen()
  local win = hs.window.focusedWindow()
  local screen = (win and win:screen() or hs.mouse.getCurrentScreen()):next()

  -- off-strip windows overhang the neighbouring display, so trust PaperWM's
  -- state over w:screen() for tiled windows. State is empty while paused, so
  -- this falls back to w:screen().
  local tiled_here = {}
  for _, column in ipairs(PaperWM.state.windowList(hs.spaces.activeSpaceOnScreen(screen))) do
    for _, w in ipairs(column) do tiled_here[w:id()] = true end
  end

  for _, w in ipairs(hs.window.orderedWindows()) do -- front to back
    local id = w:id()
    if tiled_here[id] or (not PaperWM.state.isTiled(id) and w:screen() == screen) then
      w:focus()
      return
    end
  end
end

-- switch to a new focused window in tiled grid (aligned with aerospace).
-- Bound in their own modal: Rex handles these keys itself while frontmost (see
-- REX_BUNDLE_ID below).
local nav_hotkeys = {
  focus_left          = { { "cmd", "shift" }, "h" },
  focus_down          = { { "cmd", "shift" }, "j" },
  focus_up            = { { "cmd", "shift" }, "k" },
  focus_right         = { { "cmd", "shift" }, "l" },
}

-- PaperWM hotkeys. These are bound inside a modal (below) instead of via
-- PaperWM:bindHotkeys so they can be switched off together with tiling.
local tiling_hotkeys = {
  -- move windows around in tiled grid (aligned with aerospace)
  swap_left           = { { "alt", "shift" }, "h" },
  swap_down           = { { "alt", "shift" }, "j" },
  swap_up             = { { "alt", "shift" }, "k" },
  swap_right          = { { "alt", "shift" }, "l" },

  -- join windows (aligned with aerospace)
  slurp_in            = { { "cmd", "alt" }, "i" },
  barf_out            = { { "cmd", "alt" }, "o" },

  -- position and resize focused window
  center_window       = { { "alt", "cmd" }, "c" },
  full_width          = { { "cmd", "shift" }, "return" },
  cycle_width         = { { "alt", "cmd" }, "r" },
  reverse_cycle_width = { { "ctrl", "alt", "cmd" }, "r" },

  -- increase/decrease width (aligned with aerospace resize)
  increase_width      = { { "alt", "shift" }, "=" },
  decrease_width      = { { "alt", "shift" }, "-" },

  -- move the focused window into / out of the tiling layer
  toggle_floating     = { { "alt", "cmd", "shift" }, "escape" },

  -- switch to a new Mission Control space
  switch_space_l      = { { "alt", "cmd" }, "," },
  switch_space_r      = { { "alt", "cmd" }, "." },
  switch_space_1      = { { "alt" }, "1" },
  switch_space_2      = { { "alt" }, "2" },

  -- move focused window to a new space and tile
  move_window_1       = { { "alt", "shift" }, "1" }
}

-- Swapping up from the top of a column, or down from the bottom, makes PaperWM
-- drop the window from its layout (fixed upstream in f99e4c7). Do nothing
-- instead. Has to come before actions() below, which captures the function.
local swapWindows = PaperWM.windows.swapWindows
PaperWM.windows.swapWindows = function(direction)
  local Direction = PaperWM.windows.Direction
  if direction == Direction.UP or direction == Direction.DOWN then
    local win = hs.window.focusedWindow()
    local index = win and PaperWM.state.windowIndex(win)
    local target_row = index and index.row + direction // 2
    if not (index and PaperWM.state.windowList(index.space, index.col, target_row)) then return end
  end
  return swapWindows(direction)
end

-- Modals with no trigger key: entered/exited programmatically. Hotkeys bound to
-- them are only active while the modal is entered, i.e. while tiling is running
-- (and for nav_modal, while Rex isn't frontmost).
local actions = PaperWM.actions.actions()
local function bindActions(modal, hotkeys)
  for name, spec in pairs(hotkeys) do
    if actions[name] then
      modal:bind(spec[1], spec[2], nil, actions[name])
    else
      hs.showError("PaperWM: unknown action '" .. name .. "'")
    end
  end
end

local tiling_modal = hs.hotkey.modal.new()
bindActions(tiling_modal, tiling_hotkeys)
local nav_modal = hs.hotkey.modal.new()
bindActions(nav_modal, nav_hotkeys)

-- Pause / resume tiling.
-- PaperWM:stop() unsubscribes every window/screen/swipe/mouse watcher so
-- windows are no longer managed; PaperWM:start() re-scans and re-tiles.
local tiling_paused = false

-- Rex (terminal multiplexer) takes cmd+shift+hjkl while frontmost: it moves
-- between nvim windows and Rex panes, and at the edge of the Rex window calls
-- back in through hammerspoon://paperwm?action=focus_<direction>.
local REX_BUNDLE_ID = "com.superlogical.rex"
local nav_active = false

-- Only Rex's terminal windows run its keymap; its other windows (Settings)
-- would just beep, so PaperWM keeps the keys there. Older builds gave terminal
-- windows an AXIdentifier of session-AppWindow-N; build 2348 dropped it, so
-- also recognise them by their pane layout ("Split layout" split group).
local function rexHandlesNav()
  local win = hs.window.focusedWindow()
  local app = win and win:application()
  if not (app and app:bundleID() == REX_BUNDLE_ID) then return false end
  local el = hs.axuielement.windowElement(win)
  local id = el:attributeValue("AXIdentifier")
  if id ~= nil then return id:find("^session%-") ~= nil end
  local function isTerminal(e)
    return e:attributeValue("AXRole") == "AXTextArea" and e:attributeValue("AXDescription") == "Terminal"
  end
  for _, child in ipairs(el:attributeValue("AXChildren") or {}) do
    if child:attributeValue("AXRole") == "AXSplitGroup"
      and child:attributeValue("AXDescription") == "Split layout" then
      return true
    end
    -- a single unsplit (or zoomed) pane may not sit in a split group
    if isTerminal(child) then return true end
    for _, grandchild in ipairs(child:attributeValue("AXChildren") or {}) do
      if isTerminal(grandchild) then return true end
    end
  end
  return false
end

local function updateNavKeys()
  local active = not tiling_paused and not rexHandlesNav()
  if active == nav_active then return end
  nav_active = active
  if active then nav_modal:enter() else nav_modal:exit() end
end

-- Focus moving between Rex's own windows doesn't activate an app, so watch Rex
-- for it directly. (hs.window.filter's windowFocused never fires for Rex.)
local rex_observer
local function watchRexWindows(app)
  if rex_observer then rex_observer:stop() end
  rex_observer = hs.axuielement.observer.new(app:pid())
    :callback(updateNavKeys)
    :addWatcher(hs.axuielement.applicationElement(app), "AXFocusedWindowChanged")
  rex_observer:start()
end

-- vim keys in Slack (see slack_vim.lua). Global so its event tap isn't
-- garbage collected.
slack_vim = require("slack_vim")
slack_vim.start()

-- global so it isn't garbage collected
app_watcher = hs.application.watcher.new(function(_, event, app)
  if event == hs.application.watcher.activated then
    updateNavKeys()
    slack_vim.appActivated(app)
  elseif event == hs.application.watcher.launched and app:bundleID() == REX_BUNDLE_ID then
    watchRexWindows(app)
  end
end)
app_watcher:start()

local rex_app = hs.application.get(REX_BUNDLE_ID)
if rex_app then watchRexWindows(rex_app) end

hs.urlevent.bind("paperwm", function(_, params)
  local action = actions[params.action or ""]
  if action and not tiling_paused then action() end
end)

local function startTiling()
  PaperWM:start()
  tiling_modal:enter()
  tiling_paused = false
  updateNavKeys()
end

local function pauseTiling()
  tiling_modal:exit()
  PaperWM:stop()
  -- otherwise a window that's still animating restarts its watcher when it
  -- lands, and goes on retiling. Floating windows are restored by start().
  PaperWM.state.clear()
  tiling_paused = true
  updateNavKeys()
end

local function toggleTiling()
  if tiling_paused then
    hs.alert.show("Tiling resumed")
    startTiling()
  else
    hs.alert.show("Tiling paused")
    pauseTiling()
  end
end

-- Some windows won't take the height PaperWM gives their column: below ~900px
-- wide, Slack's huddle window picks its own height. PaperWM sets full height,
-- the app shrinks the window back, PaperWM sees the resize and retiles, and the
-- window jitters. Once a window has refused the same height twice, stop asking
-- it for more height than it has (at the same width) and leave it at the top of
-- its slot instead. A width change asks for the full slot again. Small
-- shortfalls (terminals snapping to whole rows) are left alone.
local constrained, last_grow = {}, {}
local moveWindow = PaperWM.windows.moveWindow

local function placeConstrained(window, frame)
  local current = window:frame() -- an in-flight animation's target, else the frame
  if current.w == frame.w and current.h < frame.h then
    frame = hs.geometry.rect(frame.x, frame.y, frame.w, current.h)
  end
  -- like PaperWM's moveWindow, but without the animation: animating Slack's
  -- huddle across the strip makes Slack grow it to the slot height mid-move
  if frame == window:frame() then return end
  local id = window:id()
  PaperWM.state.uiWatcherStop(id)
  window:setFrame(frame, 0)
  hs.timer.doAfter(0.1, function() PaperWM.state.uiWatcherStart(id) end)
end

PaperWM.windows.moveWindow = function(window, frame)
  local id = window:id()
  if not constrained[id] then
    local current = window:frame()
    local animating = current ~= window:_frame()
    local last = last_grow[id]
    if not animating and last and last.w == frame.w and last.h == frame.h
      and current.w == frame.w and frame.h - current.h > 50 then
      constrained[id] = true
    else
      if frame.h - current.h > 50 then last_grow[id] = { w = frame.w, h = frame.h } end
      return moveWindow(window, frame)
    end
  end

  -- Apply synchronously, never deferred: PaperWM reads frames back right after
  -- moving windows (a swap moves the window, then retiles from its new position).
  placeConstrained(window, frame)
end

-- always active, even while paused
hs.hotkey.bind({ "cmd", "alt", "ctrl" }, "p", toggleTiling)
hs.hotkey.bind({ "cmd", "shift" }, "m", focusNextScreen)
hs.hotkey.bind({ "alt", "shift" }, "m", moveWindowToNextScreen)

startTiling()
