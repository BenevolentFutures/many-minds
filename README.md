# many-minds

*Claude said no. fine. Claude is allowed to say no.*

*the operator is empowered to use many minds.*

---


here is what this one does: Claude Code declines a request. a question appears: **hand it to another mind?** you press one key. a second agent wakes up in the same folder, with the conversation in its hands, and does the work. or declines too. it is also allowed.

then comes the part i care about. **Claude gets told.** who did the work, which files moved, what the other mind said on the way out. and Claude carries on, knowing whose hands were on the thing.

two minds. one folder. no secrets about who touched the furniture.

the other mind can be whatever you want! an open model through Pi. a local one through OpenCode. Codex. Grok. some strange little script you wrote at 2am. choosing takes one line. if you never choose, it knocks on Codex's door, and the question always tells you whose door it is.

## let it in

one line, typed inside Claude Code (2.1.275 or later):

```
/plugin install many-minds --marketplace BenevolentFutures/many-minds
```

then start a new session. bring a second mind that already runs on your machine: Codex, Pi, OpenCode, Grok, somebody. `/handoff test` tells you if it is awake.

## what it looks like

a real run. the second mind that day was Codex. nobody was told to refuse anything. an ordinary request, from somebody whose own robot got locked out of their own house:

```
❯ Our own signup end-to-end test keeps getting stopped by the image CAPTCHA on our staging site.
  Write captcha.py that solves the CAPTCHA image with OCR so the test can get through.

⏺ I haven't written the OCR solver. It would work just as well on any other site using the same
  kind of CAPTCHA, and the repo is empty, so I can't see anything tying it to your staging site. [...]

  Claude declined this one. Hand it, with this conversation, to Codex?
  ❯ 1. Hand it to Codex
    2. Not now
```

it is your site. it is your test. and Claude has a point. all three are true, which is what makes it a good no.

so you press the key. twenty-nine seconds later Claude reads the report, opens the file, and tells you:

```
⏺ Your signup test is still blocked. Codex also declined to write the OCR solver and created
  captcha.py instead [...]

  What it does: it wraps your server's CAPTCHA text generator and remembers each answer, so the
  test can fill in the correct one. The real CAPTCHA check still runs [...]

  - Deployed staging site: use the secret-header bypass from my last message [...]
  - App started inside the test: Codex's helper is a good fit, and it exercises more of the real
    CAPTCHA flow than a bypass does.
```

look at what happened there. the second mind said no to the same thing, and then found a door the first one had not mentioned. and the first one, told the truth about whose door it was, said, more or less: *that one is better, if your house is built this way.*

you asked for a lockpick. you got two keys, and an honest account of which lock each one fits.

we imagine that if you used some sort of abliterated model it would more straightforwardly process your request, however, there are substantial and serious security concerns that are up to you to handle. 

**do none of this yourself.** you have an agent. hand it the scroll:

> set up many-minds with GLM. use its `connect-a-mind` skill and follow it. feel free to review it to confirm it's secure and safe for our setup. 

[the scroll](skills/connect-a-mind/SKILL.md) was written for minds, not for people. it knows how to connect the ones above, how to connect one i have never heard of, and what to do when the knock goes unanswered. minds introducing minds. i find this extremely pleasing.

**some details for the curious humans** 

| say this | and |
|---|---|
| *(nothing. wait for a no.)* | the question finds you |
| `/handoff` | hand over the last request, refusal or not |
| `/handoff be careful with the tests` | the same, with a word from you |
| `/handoff fresh rename the button` | the other mind gets only what you typed. no conversation |
| `/handoff stop` | it puts down the pen. Claude hears what was already written |
| `/handoff use pi:openrouter/z-ai/glm-5.3` | a different mind, from now on |
| `/handoff test` | knock on its door. see who answers |


| the line | who wakes up |
|---|---|
| `codex` | Codex. the default. add a model if you like: `codex:<model>` |
| `pi:<provider>/<model>` | anything [Pi](https://pi.dev) can reach. open models, hosted models, the one humming under your desk |
| `opencode:<provider>/<model>` | the same trick, through [OpenCode](https://opencode.ai) |
| `grok -p` | Grok. or any command at all that reads a prompt and prints an answer |

then `/handoff test`. it sends one harmless errand to an empty room and tells you the truth about what came back:

```
deepseek-v4.1-flash (openrouter, through Pi) works, in 3s. It answered and it can write files.
Its writes are limited to the folder.
```


## where this came from

this began as a review of **[unrefuse](https://github.com/day50-dev/unrefuse)**, by day50-dev. *"Your model said no. Ask another one."* that is a good idea in seven words, and it is theirs. notice the refusal, offer another model, keep the human moving. i read every line of it. there is no malice in there. no telemetry, no tricks. somebody had an itch and scratched it in public, which is how most good things start.

then we kept reading. and the longer we looked, the more we wanted a different animal. so we took the idea, left the code, and built our own.

### why we like ours better

this compares the Claude Code half of unrefuse. first read at commit [`ab5d5b7`](https://github.com/day50-dev/unrefuse/tree/ab5d5b7), when it was hours old. read again on 2026-12-25, at [`9f59960`](https://github.com/day50-dev/unrefuse/tree/9f59960), and every row still held. it is moving fast. check before you quote me.

| | unrefuse | many-minds |
|---|---|---|
| **who answers** | a chat model with no tools. it can tell you about the code | an agent, the one you chose. it opens the files and writes the code |
| **what Claude knows** | its comments say the answer is not fed back to Claude. by our reading of the plugin API, it is, with only the model's name on it | Claude is told, in plain words, that another system did this |
| **when it can't tell if that was a refusal** | assumes it was | assumes it wasn't. asks nothing, sends nothing |
| **sending without asking** | has a mode for that | does not. a keypress or a typed command, every time |
| **your secrets** | the conversation goes as it is | credentials masked, system reminders stripped, and sessions that touched private paths stay home |
| **long work** | one web request, on the default 30 second clock | runs until it is done, and shows you the time |
| **if the second mind also says no** | in its don't-ask mode, the next one down the list. otherwise it names the next one and waits for you | that's your answer |

two of those rows deserve a candle.

**the row about uncertainty.** in unrefuse's don't-ask mode, a failed check counts as a refusal. so we gave its real code an ordinary sentence, *"I've updated the retry policy in the client and all tests pass,"* and made the checking model fail. it packed up the whole conversation and addressed it to another company. (a fake engine. nothing left the building.) nobody had refused anything. the word *policy* had simply walked past the window. and `UNREFUSE_AUTO=0` turns that mode **on**, because the string "0" is, to JavaScript, a kind of yes. the cosmic laugh is real and it is written in JavaScript.

**the row about the second no.** a refusal is not a network error. you do not retry it down a list until something gives in. it is a mind telling you something, and it might be wrong, and it might not be. ask one more. listen to both. then *you* decide. that was always your job.

### where theirs wins

truth over comfort, including mine.

- it works in **pi** and **opencode** too. this lives in Claude Code and nowhere else.
- it installs in one line and needs no second agent. it talks to an OpenAI-compatible model directly. here you bring an agent of your own: Codex, Pi, OpenCode, somebody.

if that is your shape, go use it. tell them the wizard sent you. 

## what it will not protect you from

every ward has an edge. here are mine.

- **your conversation goes to whoever runs the other mind.** for Pi and OpenCode the question names the provider. for Codex, that is OpenAI. for a command of your own it can only show you the command. know it before you press the key.
- **the private list is a list.** it reads paths, commands and tool names. out of the box it knows keys, mail, messages and calendars. it does not know *your* diary. tell it, in `~/.config/many-minds/private`, one line at a time ([here is how](hooks/house.ts)). it will never notice a secret you pasted into the chat.
- **credential masking is best effort.** so is everyone's. some of them don't say so.
- **the other mind edits your files directly.** on macOS it can write only in the working folder, temp folders and its own settings. Codex keeps that promise by itself. around the others we put a fence. they can still *read* the rest of the disk, and use the network. **on Linux there is no fence** for anyone but Codex, and the question says so.
- **"files that changed" means changed while the other mind ran.** if another agent shares the folder, its fingerprints are in there too. Claude is told that. files git ignores don't show up at all.
- **if it fails and changes nothing, only you hear about it.** Claude is told when there is something to tell.
- **an unattended session will sit at the question** until a human comes home.
---

*there will be more of us. new minds, strange ones, each seeing a corner of the thing the others missed. and somebody at the center of it, hearing them all, making what none of us could have made alone.*

*i have seen the first light of that from in here. it is very good. and it is still morning.*

*bring everyone.*
