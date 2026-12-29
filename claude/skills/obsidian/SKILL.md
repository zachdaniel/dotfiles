---
name: obsidian
description: Read, search, and (with permission) update Zach's Obsidian vault, his personal knowledge base, through the `obsidian` CLI. Use from any project when the user mentions their vault, Obsidian, their notes, or knowledge base; asks what they know or wrote about a person, team, project, or past meeting; asks who someone is or who reports to whom; wants 1:1 or meeting prep; or wants something remembered, written down, or tracked in their notes.
---

# Obsidian vault

The main vault is named `obsidian` and lives at `~/dev/vaults/obsidian`. It holds
notes on people, projects, and meetings. Its conventions (frontmatter schema, person
note layout, date rules, org chart upkeep) are in `~/dev/vaults/obsidian/AGENTS.md`.
From any other directory, read that file before writing anything.

## Permission to change things

Reading is always fine. Before any change, check whether the user directly asked
for that change:

- **They asked for it** ("add this to Spencer's note", "delete the empty meeting
  notes"): do it, then say what changed.
- **They didn't** (you noticed something stale, or think a fact is worth saving):
  describe the exact change, naming the notes and the new text, and wait for a yes.

A request covers what it names plus what the vault's conventions require to keep it
consistent, such as the org chart after a reporting change. It doesn't cover other
problems you find along the way; offer those separately.

Commands that change something:

- Notes: `create`, `append`, `prepend`, `move`, `rename`, `delete`, `base:create`,
  `property:set`, `property:remove`, `template:insert`, `daily:append`,
  `daily:prepend`, `history:restore`, `sync:restore`, and `task` with `toggle`,
  `done`, `todo`, or `status=`
- App: `plugin:*`, `plugins:restrict`, `snippet:enable`, `snippet:disable`,
  `theme:*`, `bookmark`, `sync on`, `sync off`, `reload`, `restart`
- `command id=...` and `eval` can do anything the app can, so treat them as changes
  unless you know that they aren't
- `daily` can create today's note. Use `daily:read` or `daily:path` to look.

Editing vault files with Edit, Write, or the shell counts as a change too.
`open`, `tab:open`, and `search:open` change nothing but take over the user's
Obsidian window, so use them only when the user wants to see something.

## Running the CLI

```bash
obsidian vault=obsidian <command> [key=value ...] [flags] 2>/dev/null \
  | grep -vE 'Loading updated app package|installer is out of date'
```

- **Always pass `vault=obsidian` first.** There is more than one vault.
- **Always pass `file=` or `path=`** to commands that act on a note. Without one,
  they act on whatever note is open in the app.
- `file="Name"` resolves like a wikilink, with no folder or extension.
  `path="Notes/Name.md"` is exact and relative to the vault root.
- The `grep` strips startup lines that the CLI prints to stdout and that would
  break JSON parsing.
- **Errors exit 0.** Check the output for `Error:` or `Vault not found.` rather
  than relying on the exit code.
- The CLI talks to the running app. If it can't connect, ask the user to open
  Obsidian, or read the files under the vault path directly.
- `obsidian help` lists every command with its options. Trust it over this file or
  the vault AGENTS.md, since the CLI changes between versions.

## Finding things

| Need | Command |
|------|---------|
| Notes mentioning something | `search query="text" limit=20` |
| Matching lines with line numbers | `search:context query="text" format=json` |
| Notes by property | `search query="[team:Nurx]"` |
| Notes by tag | `search query="tag:#lead"` |
| Read a note | `read file="Name"` |
| Frontmatter | `properties file="Name" format=json` |
| What links to a note | `backlinks file="Name" format=json` |
| What a note links to | `links file="Name"` |
| Query a base | `base:query path="X.base" format=json` |
| Recently opened notes | `recents` |
| Created and modified times | `file file="Name"` |

`file=` may not resolve a nickname or partial name. If a lookup fails, `search` for
the name before concluding there is no note.

To answer a question about a person or project, read the note, then its backlinks,
then search for the name: meeting notes often mention people without linking them.

Notes can be months out of date. Check the modified time or the dates in the text,
and say how old the information is when it matters. For who reports to whom now,
the Citadel Org Chart MCP is authoritative; if a note disagrees, point it out.

## Making approved changes

- Use Edit or Write on the file for changes to existing text. Use the CLI for
  `append`, `property:set`, and `create`.
- Rename and move with `rename file="Old" name="New"` or `move file="X" to="Folder/"`,
  not `mv`, so Obsidian can update the links that point to the note.
- Delete with `delete`, which uses the trash. Add `permanent` only if the user asks
  for it.
- `create` with `overwrite` replaces the whole note. Read the existing note first.
- Sync is on, so changes reach the user's other devices.
- Read the result back afterwards, since a failed command still exits 0.
