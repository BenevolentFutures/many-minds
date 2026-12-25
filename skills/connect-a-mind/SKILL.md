---
name: connect-a-mind
description: Set up many-minds, or change which agent or model it hands requests to when Claude declines - any model through Pi or OpenCode (hosted, open or local), Codex, Grok, another command-line agent, or a plain LLM API. Use when someone asks to install or set up many-minds, to use a different model or agent for /handoff, to add their own, or when /handoff says a mind does not work.
---

# Connect a mind

many-minds hands a request to another agent. Which one is **a single line of text**. Your job is to pick
the line, save it, and prove it works. You can run every command here yourself.

`<plugin>` below is the many-minds folder, the one that holds `README.md` and `skills/`. If many-minds is
installed (`claude plugin list` shows it), leave `--plugin-dir <plugin>` out of every command.

## 1. Pick the line

| They want | The line | Needs |
|---|---|---|
| Codex (the default) | `codex` or `codex:<model>` | `codex`, logged in |
| An open or local model, or almost any hosted one | `pi:<provider>/<model>` | `pi`; `pi --list-models` shows the names |
| The same, and they already use OpenCode | `opencode:<provider>/<model>` | `opencode`; `opencode models` shows the names |
| Grok | `grok -p` | `grok`, logged in |
| Another command-line agent | its headless command | see "Any other agent" |
| A plain LLM API, no agent | the path of a small script | see "A plain LLM API" |

If they named only a model, use Pi, or OpenCode if that is the one installed. Join the provider and model
columns of `pi --list-models` with a slash: `openrouter` and `z-ai/glm-5.3` make `pi:openrouter/z-ai/glm-5.3`.

**Tell the person who will receive their conversation** before you save it: a handoff sends the whole
session to that provider. If they did not choose the provider themselves, ask.

- **A router such as OpenRouter passes it on** to whichever host serves the model. Look at the routing
  settings in Pi (`~/.pi/agent/models.json`) or OpenCode, and tell them which hosts are allowed and whether
  those may keep the data. If nothing limits the hosts, say that, and offer to set it.
- **A model on their own computer** sends it nowhere. On another computer of theirs, it crosses the network
  between the two, in the clear if the address starts with `http://`.

## 2. Save it and test it

```sh
claude -p --plugin-dir <plugin> "/handoff use pi:openrouter/z-ai/glm-5.3" < /dev/null
claude -p --plugin-dir <plugin> "/handoff test" < /dev/null
```

`use` applies to every session from then on. `test` sends one harmless request from an empty temp folder,
never the conversation. You are done when it says **"It answered and it can write files."** Report that
line to the person as it came.

`/handoff use` alone says which mind is in use. The choice is kept in `~/.config/many-minds/mind`.
Inside a session, the person types the same commands without `claude -p`.

## 3. First time only: their private list

A session that touches private material is never handed over. Built in: SSH, GPG, AWS and netrc files, the
macOS mail, messages and keychain folders, Claude's memory, and any tool with "calendar" or "mail" in its name.
**It knows nothing else about this person.** Ask what should never leave (notes, a journal, client folders,
`.env` files) and write it to `~/.config/many-minds/private`, one rule a line: a kind, then a regular
expression.

```
path clients/|\bjournal/
command ^\s*himalaya\b
tool slack
skill ^inbox$
mind deepseek
```

`path` matches file paths and text in shell commands. `mind` names minds never to use. Then run
`/handoff use` as in step 2, without a mind: it should count their rules. A line it cannot read stops every
handoff, and the message says which.

Say plainly that the list sees what tools touched, not text pasted into the chat.

## 4. Load the plugin

Already installed? Nothing to do: it is on in every new session. To install it (Claude Code 2.1.275 or later):

```sh
claude plugin install many-minds --marketplace BenevolentFutures/many-minds
```

To have it in some sessions only, skip the install and start those from a copy of the folder. The choice of
mind is remembered either way:

```sh
claude --plugin-dir <plugin>
```

## Any other agent

It fits if one command does all of this:

1. reads the prompt from **standard input**
2. works in the **current folder**, without stopping to ask permission
3. prints its answer to **standard output**, and exits with 0 when it worked

Read its `--help` for "print", "headless", "non-interactive" or "single", and for a flag that approves
tools by itself. Try it by hand in an empty folder, then use it:

```sh
echo "Create hello.txt containing the word pineapple, then say what you did." | the-agent --its-flags
```

The line is run directly, without a shell: quotes work; pipes, variables and `~` do not. If the agent
wants its prompt as an argument, or needs any of those, wrap it in an executable script and use the
script's full path:

```sh
#!/bin/sh
exec the-agent --auto --prompt "$(cat)"
```

If the agent hands its work to a background server, find the flag that stops that. Otherwise the write
limit below does not reach it.

## A plain LLM API

An API can only answer in words: it cannot open or change files. Offer Pi first, which gives the same
model hands. If they still want the bare API, save this as `~/.config/many-minds/<name>.py` (it has to outlive
this session), make it executable, and use its full path as the line. It speaks to any OpenAI-compatible
server, Ollama included. `curl -s <URL>/models` lists what a server has.

```python
#!/usr/bin/env python3
import json, os, sys, urllib.request

URL = "http://localhost:11434/v1"
MODEL = "the-model"
KEY = os.environ.get("THE_API_KEY", "")  # leave empty for a local server

NO_HANDS = "You have no tools here: you cannot open, create or change files. Answer in words and code, and never say you changed anything."

messages = [{"role": "system", "content": NO_HANDS}, {"role": "user", "content": sys.stdin.read()}]
body = json.dumps({"model": MODEL, "messages": messages}).encode()
headers = {"Content-Type": "application/json", **({"Authorization": f"Bearer {KEY}"} if KEY else {})}
with urllib.request.urlopen(urllib.request.Request(f"{URL}/chat/completions", body, headers), timeout=600) as r:
    print(json.load(r)["choices"][0]["message"]["content"])
```

Here the test should say **"It answered but did not write the file"**. For a plain API that is a pass.
Trust that line over the model's own words: some models say they made the file anyway.

## When the test fails

| It says | Usually |
|---|---|
| `There is no command "x" here` | not installed, or not on the PATH Claude Code was started with; use the full path |
| `No API key found`, `not logged in` | the person logs in to that tool themselves, once, in their own terminal |
| `Model unavailable`, `not found` | the name is off; copy it from the tool's own list |
| `Operation not permitted` | the write limit: the agent keeps files somewhere unusual (next section) |
| `printed no answer` | it wrote its answer elsewhere, or needs its headless flag |
| `stopped after 3m` | it is waiting for a permission or a login; run it by hand to see the question |

## Do not

- **Put a key in the line.** It is saved as plain text and shown on screen. Use the tool's own login, or an
  environment variable read by a script.
- **Loosen the write limit to make a test pass.** On macOS every mind but Codex (which limits itself) may
  write only in the working folder, temp folders, and its own settings: `~/.<command>`, and the folder of
  that name in `~/.config`, `~/.cache`, `~/.local/share`, `~/.local/state` and `~/Library`. An agent whose
  settings folder has a different name than its command needs a change to `confine` in `hooks/mind.ts`; show
  the person that change first. On other systems there is no limit, and the question says so.
- **Remove the question.** A person decides each handoff.
- **Let a project choose the mind.** The choice lives in the home folder so that a cloned repository
  cannot decide what runs.

## Give an agent its own short name

Only worth it for one used often. Add a case to `parseMind` in `hooks/mind.ts`, as `pi` has, add a line to
its test in `tests/core.test.ts`, and run:

```sh
claude plugin validate <plugin> && claude plugin test <plugin>
```
