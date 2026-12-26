-- Indentation for Blood: one step in from the line that opens a bracket, and one for a line that
-- goes on with the statement above it. It never needs the text below a line, so it also works in a
-- function that isn't finished, and it needs no parser.
local M = {}

---The operators that join two parts of a statement, and what comes after one: a "value", which is
---laid out like a statement of its own, or the "rest".
M.joins = {}
local VALUE = "= => += -= *= /= %= &= |= ^= <<= >>="
local REST = "is -> ?? || && | & ^ == != < <= > >= << >> + - * / %"
for word in VALUE:gmatch("%S+") do M.joins[word] = "value" end
for word in REST:gmatch("%S+") do M.joins[word] = "rest" end

---The words that go on with a header at the start of a line. At the end of one they don't count,
---because most of them can be the name of a variable.
M.clauses = { needs = true, fails = true, requires = true, ensures = true, where = true }

---A bracket or string that is open at the start of a line.
---@class blood.indent.Open
---@field from integer    the line from which its content is one step in
---@field first integer   the line where the statement or item in it starts
---@field up? blood.indent.Open  what is open around it
---@field stops? string   for a string: a pattern for all that isn't plain text in it
---@field arms? "match"|"catch"  whose arms are in it; their patterns line up

---@class blood.indent.State
---@field top blood.indent.Open  the innermost one
---@field next? "new"|"value"|"rest"  what the code above announces: something new after an opening
---                                   bracket or `,`, or what comes after an operator

-- What isn't plain text in code, in a string with `${ .. }`, in a `b".."` or `c".."`, and in a
-- block string, which ends only at the start of a line. In a raw string, that's only its end.
local CODE, TEXT, BYTES, BLOCK = "[\"'/{}()%[%]]", '[\\"$]', '[\\"]', "[\\$]"

---What is open after a line, and the code in it: without its comment, with only the opening quote
---of a literal, and with a `(` for the `${` of a hole.
local function scan(text, lnum, top)
  local code, at = "", 1
  local ended = top.stops == BLOCK and text:match('^%s*"""()')
  if ended then top, at = top.up, ended end
  while true do
    local s, e = text:find(top.stops or CODE, at)
    if not top.stops then code = code .. text:sub(at, e) end
    if not s then return top, code end
    local c, two = text:sub(s, s), text:sub(s, s + 1)
    at = e + 1
    if top.stops then
      if c == '"' then
        top = top.up
      elseif two == "${" then
        top, at, code = { from = lnum, first = lnum, up = top }, s + 2, code .. "("
      elseif c == "\\" or two == "$$" then
        at = s + 2
      end
    elseif two == "//" then
      return top, code:sub(1, -2)
    elseif c == "'" then
      at = text:match("^'\\?.[^']*'()", s) or at
    elseif c == '"' then
      local stops = TEXT
      local hashes = code:match('%f[%w_#]r(#*)"$')
      if hashes then
        stops = '"' .. hashes
      elseif code:find('%f[%w_#][bc]"$') then
        stops = BYTES
      elseif text:sub(s, s + 2) == '"""' then
        stops, at = BLOCK, s + 3
      end
      top = { from = lnum, first = lnum, up = top, stops = stops }
    elseif c:find("[{(%[]") then
      local arms = code:match("%f[%w_](match) [^{]*{$") or code:match("%f[%w_](catch) {$")
      top = { from = lnum, first = lnum, up = top, arms = arms }
    elseif c ~= "/" then
      top = top.up or top
    end
  end
end

local function line(lnum) return vim.api.nvim_buf_get_lines(0, lnum - 1, lnum, false)[1] or "" end

---Where a line with this text goes: the line it's measured from, how many steps in from there, and
---whether a statement or item starts in it.
local function place(state, body)
  local top = state.top
  if body:find("^[})%]]") then return top.from, 0, false end
  if state.next == "value" then return top.first, 1, true end
  if state.next == "rest" then return top.first, 1, false end
  if not state.next then
    local word = body:match("^%S*")
    if word == "else" or word == "catch" then
      -- They line up with an `if` or `try` that starts the statement.
      local head = line(top.first):match("^%s*(%l+) ")
      return top.first, (head == "if" or head == "try") and 0 or 1, false
    elseif top.arms and word == "|" then
      return top.first, 0, false
    elseif M.joins[word] or M.clauses[word] or body:find("^%.[%l_]")
      or (top.arms and word == "if") then
      return top.first, 1, false
    end
  end
  if not top.up then return nil, 0, true end
  return top.from, 1, true
end

---The state after a line.
local function after(state, text, lnum)
  local top, body = state.top, vim.trim(text)
  if not top.stops and body ~= "" and not body:find("^//") then
    local _, _, new = place(state, body)
    if new then top = { from = top.from, first = lnum, up = top.up, arms = top.arms } end
  end
  local code
  top, code = scan(text, lnum, top)
  code = vim.trim(code)
  if top.stops then return { top = top } end
  if code == "" then return { top = top, next = state.next } end
  if code:find("{$") and top.up.first < lnum then
    -- The block of a statement that spans lines is in from the statement's first line, unless this
    -- line has a block of its own.
    local own = top.arms == "match"
      or not state.top.stops and (body:find("^else ") or body:find("^catch "))
    if not own then top.from = top.up.first end
  end
  return { top = top, next = code:find("[{(%[,]$") and "new" or M.joins[code:match("%S+$")] }
end

---For each buffer, the state at the start of its lines, as far as it is known.
local states_of = {}

---Neovim writes a line's indent anew even for -1, as spaces. 'preserveindent' keeps the tabs in a
---string. It is on only until the next line of code or the end of the command.
local function keep_tabs(states, buf, on)
  if on == (states.keeps or false) or (on and vim.bo.preserveindent) then return end
  vim.bo[buf].preserveindent, states.keeps = on, on
  if on then
    vim.schedule(function()
      if vim.api.nvim_buf_is_valid(buf) then keep_tabs(states, buf, false) end
    end)
  end
end

---The indent of a line in columns, or -1 to leave a line that starts in a string as it is.
function M.get(lnum)
  local buf = vim.api.nvim_get_current_buf()
  local states = states_of[buf]
  if not states then
    states = { { top = { from = 1, first = 1 }, next = "new" } }
    states_of[buf] = states
    vim.api.nvim_buf_attach(buf, false, {
      -- `first` counts from 0. The state at the start of the first changed line still holds.
      on_lines = function(_, _, _, first)
        for i = #states, first + 2, -1 do states[i] = nil end
      end,
      on_detach = function() states_of[buf] = nil end,
    })
  end
  for i = #states, lnum - 1 do states[i + 1] = after(states[i], line(i), i) end
  local state = states[lnum]
  local in_string = state.top.stops ~= nil
  keep_tabs(states, buf, in_string)
  if in_string then return -1 end
  local from, steps = place(state, vim.trim(line(lnum)))
  return (from and vim.fn.indent(from) or 0) + steps * vim.fn.shiftwidth()
end

return M
