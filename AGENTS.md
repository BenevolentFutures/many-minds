# many-minds

A Claude Code plugin (hooks module). When Claude declines a request, it asks the operator whether to
hand it to another mind on this machine: the one they chose, or Codex if they never chose. That agent works in the same
folder, and Claude is then told what happened. It began as a review of `day50-dev/unrefuse`; no code is
shared.

To set it up or change the mind, follow `skills/connect-a-mind/SKILL.md`. This file is for changing the
plugin itself.

## Use

- Install it: `claude plugin install many-minds --marketplace BenevolentFutures/many-minds` (this repo is its
  own marketplace: `.claude-plugin/marketplace.json`). Installed copies follow `version` in `plugin.json`, so
  raise it with every release.
- Load a working copy for one session: `claude --plugin-dir <this folder>`
- After a decline: **Hand it to** the mind in use, by name, or **Not now**.
- `/handoff [note]` hands over the last request at any time. `/handoff fresh <request>` sends only the
  typed words. `/handoff stop` ends the run. `/handoff use <mind>` changes the mind for every session,
  `/handoff test` proves it. All run headless too: `claude -p --plugin-dir . "/handoff test" < /dev/null`.

## Rules it keeps

- Nothing goes to another mind without a keypress or a typed command. A failed or unclear refusal check
  asks nothing.
- Private material never goes, whichever mind is in use. A session whose tool calls touched it is
  refused, and the mark outlives compaction. The rules are the built-in ones in `hooks/house.ts` plus
  the operator's in `~/.config/many-minds/private`. They match paths, commands and tool names, so
  private text pasted or typed into the chat is not caught. A list that cannot be read stops every
  handoff.
- The mind and the private list are read only from the operator's home, never from a project, so a
  cloned repository cannot decide what runs or what is private. A bad line is an error, never a quiet
  return to the default.
- One mind per keypress. A second no is never retried on a third.
- System reminders (memory, instructions) are stripped and credentials masked before sending.
- A mind writes only in the working folder, temp folders and its own settings. Codex limits itself
  (`workspace-write`); the rest run under macOS `sandbox-exec` (`confine` in `hooks/mind.ts`). All can
  read the rest of the disk, and those others can use the network. Off macOS nothing limits them, and
  the question says so.
- Claude is told in plain words that it did not do the work, and the mind's report is quoted as
  information, not instructions.

## Layout

`hooks/mind.ts` turns one line into a mind: its name, its command, its write limit, and how to read its
output. `hooks/house.ts` holds what is private. `hooks/core.ts` is pure logic. `hooks/register.ts` holds
everything that touches `$`.

## Traps

- The engine follows `$` only into functions declared at the top level of a file.
- `opencode run` hands work to a background server unless `--standalone` is given, and the write limit
  would not reach that server.
- Wrappers that c11 and cmux put around these tools read `C11_*` and `CMUX_*`. Both are blanked, or a
  mind renames the panel it was called from.
- Codex's event log omits files it changes through the shell, so changed files come from comparing
  modified times and sizes before and after. Changes by other agents in that window are listed too.

## Check

`claude plugin validate . && claude plugin test .`, and `tsc -p .` once a session has loaded the plugin
(loading writes the API types it needs).
