-- The Rex side of rex-open, run with `rex do`. Parameters come from the
-- environment:
--
--   PID=n
--       Print "session ID<TAB>block ID" of the pane whose foreground program
--       is process n (a Claude session, say), if any.
--   SESSION=id [ANCHOR=block ID]
--       Print where to open a file in the session, tab-separated:
--         nvim<TAB>window ID<TAB>block ID<TAB>nvim path
--             an nvim running there: in ANCHOR's tab, else the active tab,
--             else any other tab
--         split<TAB>window ID<TAB>block ID<TAB>right|below
--             no nvim: split this block (ANCHOR, else the active tab's
--             focused pane) along its longer side

local TERMINAL = "com.superlogical.terminal"

local function env(name)
  local value = os.getenv(name)
  if value == "" then return nil end
  return value
end

local function process(session_id, block_id)
  local ok, proc = pcall(rex.block.call, TERMINAL, "process", { session_id = session_id, block_id = block_id })
  return ok and proc or nil
end

if env("PID") then
  local pid = tonumber(env("PID"))
  local list = rex.call("session.list", {})
  for _, s in ipairs(list and list.sessions or {}) do
    rex.call("session.attach", { session_id = s.session_id })
    local blocks = rex.call("session.list_blocks", { session_id = s.session_id })
    for _, b in ipairs(blocks and blocks.blocks or {}) do
      local proc = process(s.session_id, b.block_id)
      if proc and proc.foreground and proc.foreground.pid == pid then
        print(s.session_id .. "\t" .. b.block_id)
        return
      end
    end
  end
  return
end

local session_id = env("SESSION")
local anchor = env("ANCHOR")

rex.call("session.attach", { session_id = session_id })
local view = assert(rex.call("session.view", { session_id = session_id }))

local function terminals(win, out)
  for _, layer in ipairs(win.layers or {}) do
    for _, b in ipairs(layer.blocks or {}) do
      if b.creator_name == TERMINAL then table.insert(out, { window = win, block = b.block_id }) end
    end
  end
  return out
end

local function holds(win, block_id)
  for _, c in ipairs(terminals(win, {})) do
    if c.block == block_id then return true end
  end
  return false
end

-- The anchor's tab (or the active one) first, its anchor or focused pane
-- first, then the other tabs
local first
for _, win in ipairs(view.windows or {}) do
  if (anchor and holds(win, anchor)) or (not anchor and win.window_id == view.active_window_id) then first = win end
end
local split_block = anchor or (first and first.focused_block_id)
if not (first and split_block) then error("no pane to open beside", 0) end

local candidates = { { window = first, block = split_block } }
terminals(first, candidates)
for _, win in ipairs(view.windows or {}) do
  if win ~= first then terminals(win, candidates) end
end

for _, c in ipairs(candidates) do
  local proc = process(session_id, c.block)
  local fg = proc and proc.foreground
  if fg and fg.name == "nvim" and fg.path then
    print(table.concat({ "nvim", c.window.window_id, c.block, fg.path }, "\t"))
    return
  end
end

-- Split along the longer side, in pixels
local direction = "right"
local ok, size = pcall(rex.block.call, TERMINAL, "size", { session_id = session_id, block_id = split_block })
if ok and size and size.columns and size.rows then
  local width = size.columns * (size.cell_width_px or 1)
  local height = size.rows * (size.cell_height_px or 2)
  if height > width then direction = "below" end
end
print(table.concat({ "split", first.window_id, split_block, direction }, "\t"))
