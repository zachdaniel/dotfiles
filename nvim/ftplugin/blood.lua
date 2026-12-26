if vim.b.did_ftplugin then return end
vim.b.did_ftplugin = 1

vim.bo.shiftwidth = 4
vim.bo.expandtab = true
-- With `//` alone, `gq` would turn all but the first line of a `///` comment into `//` comments.
vim.bo.comments = ":///,://"
vim.bo.commentstring = "// %s"
vim.b.undo_ftplugin = "setlocal shiftwidth< expandtab< comments< commentstring<"
