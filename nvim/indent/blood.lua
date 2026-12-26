if vim.b.did_indent then return end
vim.b.did_indent = 1

vim.bo.indentexpr = "v:lua.require'blood.indent'.get(v:lnum)"
-- A line moves to its place as soon as its start shows what it is: at a bracket, at the first
-- letter of a `.method`, and at the space after a word or operator that goes on with the line
-- above.
local indent = require("blood.indent")
local keys = { "0{", "0}", "0)", "0]", "!^F", "o", "O", "0=if ", "0=else ", "0=catch " }
for _, words in ipairs({ indent.joins, indent.clauses }) do
  for word in pairs(words) do table.insert(keys, "0=" .. word .. " ") end
end
for letter in ("_abcdefghijklmnopqrstuvwxyz"):gmatch(".") do table.insert(keys, "0=." .. letter) end
vim.bo.indentkeys = table.concat(keys, ",")
vim.b.undo_indent = "setlocal indentexpr< indentkeys<"
