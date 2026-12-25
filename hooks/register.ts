/**
 * many-minds for Claude Code.
 *
 * When Claude declines a request, ask the operator whether to hand it to another mind on
 * this machine: Codex, unless they chose another (mind.ts). It works in the same folder. When it ends,
 * Claude is told that another system did the work, which files changed and what it
 * reported, and carries on from there.
 *
 * Nothing is sent without the operator's keypress or typed command, and never from a
 * session that has touched private material.
 */
import type { EngineInterface, HookStream, ProcessSpawnChunk, ProcessSpawnResult, Register } from 'claude-code'
import {
  changedFiles,
  claudeReport,
  duration,
  handoffPrompt,
  isPrivateFolder,
  isRefusalVerdict,
  judgePrompt,
  mayBeRefusal,
  privateInTranscript,
  privateReason,
  toTranscript,
  type Brief,
  type Msg,
  type Outcome,
  type Snapshot,
} from './core.ts'
import { matchAny, readHouse, type House } from './house.ts'
import { confine, DEFAULT_MIND, MIND_FORMS, newProgress, parseMind, readLine, type Mind, type Progress } from './mind.ts'

const NOT_NOW = 'Not now'
const REDACT_CHARS = 100_000
const TEST_MS = 180_000

/** Blanked so that a mind does not act on the terminal panel (c11, cmux) this session sits in, or think it is inside Claude. */
const NOT_THIS_PANEL = Object.fromEntries(
  [
    'C11_PANEL_ID', 'C11_SURFACE_ID', 'C11_TAB_ID', 'C11_SHELL_INTEGRATION', 'C11_SOCKET_PATH',
    'CMUX_PANEL_ID', 'CMUX_SURFACE_ID', 'CMUX_TAB_ID', 'CMUX_SHELL_INTEGRATION', 'CMUX_SOCKET_PATH',
    'HC_TERMINAL_ID', 'HC_SOCKET', 'HC_TERMINAL_SOCKET', 'CLAUDECODE',
  ].map((name) => [name, '']),
)

type Stream = HookStream<ProcessSpawnChunk, ProcessSpawnResult>
type Run = { isStopped: boolean; stop: () => void; stopped: Promise<'stopped'> }

function newRun(): Run {
  let resolve: (v: 'stopped') => void = () => undefined
  const promise = new Promise<'stopped'>((r) => (resolve = r))
  const run: Run = {
    isStopped: false,
    stopped: promise,
    stop: () => {
      run.isStopped = true
      resolve('stopped')
    },
  }
  return run
}

const alreadyWorking = () => `${state.working} is already working. /handoff stop ends it.`
const plain = (s: string) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim()
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Mask credentials, a bounded piece at a time. Throws if a piece cannot be masked. */
async function redact($: EngineInterface, text: string): Promise<string> {
  let out = ''
  let rest = text
  while (rest) {
    let end = Math.min(rest.length, REDACT_CHARS)
    if (end < rest.length) {
      // Cut at a line end, so a credential is not split across two pieces.
      const newline = rest.lastIndexOf('\n', end - 1)
      if (newline > 0) end = newline + 1
    }
    out += await $.session.redact(rest.slice(0, end))
    rest = rest.slice(end)
  }
  return out
}

/** The uncommitted files of the repository holding `cwd`; undefined outside one. */
async function snapshot($: EngineInterface, cwd: string): Promise<Snapshot | undefined> {
  try {
    const top = await $.process.run(['git', '-C', cwd, 'rev-parse', '--show-toplevel'])
    if (top.exitCode !== 0) return undefined
    const root = top.stdout.trim()
    const [head, listed, deleted, info] = await Promise.all([
      $.process.run(['git', '-C', root, 'rev-parse', '--short', 'HEAD']),
      $.process.run(['git', '-C', root, 'ls-files', '-z', '-m', '-o', '--exclude-standard'], { timeoutMs: 60_000 }),
      $.process.run(['git', '-C', root, 'ls-files', '-z', '-d'], { timeoutMs: 60_000 }),
      $.session.info(),
    ])
    if (listed.exitCode !== 0 || listed.isStdoutTruncated) return undefined
    const files = new Map<string, string>()
    if (listed.stdout) {
      const format = info.platform === 'macos' ? ['-f', '%Fm %z %N'] : ['-c', '%.Y %s %n']
      // Reads times and sizes, never contents. A file already gone makes stat complain; that is fine.
      const stat = await $.process.run(['xargs', '-0', 'stat', ...format], { cwd: root, stdin: listed.stdout, timeoutMs: 60_000 })
      for (const line of stat.stdout.split('\n')) {
        const m = /^(\S+ \d+) (.+)$/.exec(line)
        if (m) files.set(m[2]!, m[1]!)
      }
    }
    for (const name of deleted.stdout.split('\0')) if (name) files.set(name, 'deleted')
    return { root, head: head.exitCode === 0 ? head.stdout.trim() : 'none', files }
  } catch {
    return undefined
  }
}

const state = {
  isInteractive: false,
  current: undefined as Run | undefined,
  /** What the mind at work is called. */
  working: '',
  /** The turn that answers our own report is not checked, or a decline there would loop. */
  isReportTurn: false,
  lastDeclined: false,
  /** Sessions known to hold private material, by store key, with the reason. */
  privateIn: new Map<string, string>(),
}

// The operator's own settings live in their home, never in a project: a cloned repository must not
// choose what runs, or what counts as private.
async function setting($: EngineInterface, name: 'mind' | 'private'): Promise<{ file: string; text: string | undefined }> {
  const file = `${await $.env.get('HOME')}/.config/many-minds/${name}`
  return { file, text: (await $.fs.exists(file)) ? await $.fs.read(file) : undefined }
}

/** What is private here, or why that cannot be known, which stops every handoff. */
async function readRules($: EngineInterface): Promise<House | string> {
  const { file, text } = await setting($, 'private')
  const house = readHouse(text ?? '')
  return typeof house === 'string' ? `${file}: ${house}` : house
}

async function markKey($: EngineInterface): Promise<string> {
  return `private:${await $.session.id()}`
}

async function whyPrivate($: EngineInterface, messages: readonly Msg[]): Promise<string | undefined> {
  const key = await markKey($)
  const marked = state.privateIn.get(key) ?? (await $.store.get(key))
  if (marked) return String(marked)
  const house = await readRules($)
  if (typeof house === 'string') return house
  const cwd = await $.session.cwd()
  return isPrivateFolder(house, cwd) ? cwd : privateInTranscript(house, messages)
}

async function conversation($: EngineInterface): Promise<readonly Msg[]> {
  return (await $.session.messages({ as: 'api' })) as readonly Msg[]
}

// ---------- which mind ----------

async function allowedMind($: EngineInterface, line: string): Promise<Mind | string> {
  const house = await readRules($)
  if (typeof house === 'string') return house
  return matchAny(house.mind, line) ? `${line} is not to be used from here (~/.config/many-minds/private).` : parseMind(line)
}

/** The mind in use, or why there is none. A bad line is an error, never a quiet return to the default. */
async function chosenMind($: EngineInterface): Promise<Mind | string> {
  const { text } = await setting($, 'mind')
  const line = text?.split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('#'))
  return allowedMind($, line ?? DEFAULT_MIND)
}

async function useMind($: EngineInterface, line: string): Promise<string> {
  const now = await chosenMind($)
  const house = await readRules($)
  const rules = typeof house === 'string' ? '' : house.own ? ` Private list: the built-in rules and ${house.own} of yours.` : ' Private list: the built-in rules only.'
  if (!line) return `${typeof now === 'string' ? now : `Using ${now.called}.`}${rules}\nChange it with /handoff use and one of: ${MIND_FORMS}.`
  const mind = await allowedMind($, line)
  if (typeof mind === 'string') return `Not changed. ${mind}`
  const command = mind.argv('.')[0]!
  const found = await $.process.run(['which', command]).catch(() => undefined)
  if (found?.exitCode !== 0) return `Not changed. There is no command "${command}" here. (To send words starting with "use" as a note, start with another word.)`
  await $.fs.write((await setting($, 'mind')).file, `${mind.spec}\n`)
  return `Now using ${mind.called}, in every session. /handoff test checks that it works.`
}

/** Whether this plugin can limit the mind's writes, and its command with that limit on. */
async function command($: EngineInterface, mind: Mind, cwd: string): Promise<{ argv: string[]; isConfined: boolean }> {
  const argv = mind.argv(cwd)
  if (mind.confinesItself || (await $.session.info()).platform !== 'macos') return { argv, isConfined: false }
  const real = await $.process.run(['realpath', cwd, String(await $.env.get('HOME'))])
  const [folder, home] = real.stdout.trim().split('\n')
  if (real.exitCode !== 0 || !folder || !home) throw new Error(`could not resolve ${cwd}`)
  return { argv: confine(argv, folder, home), isConfined: true }
}

/** Run a mind to its end or until stopped, filling `progress`. Says how it ended. */
async function runMind($: EngineInterface, mind: Mind, argv: string[], cwd: string, prompt: string, run: Run, progress: Progress): Promise<Outcome['ended']> {
  let code: number | null = null
  let stderr = ''
  try {
    const stream: Stream = $.process.spawn({ argv, cwd, env: NOT_THIS_PANEL, input: prompt })
    let pending = ''
    while (true) {
      const piece = await Promise.race([stream.next(), run.stopped])
      if (piece === 'stopped') {
        // Closing the stream ends the child. Give it a moment to go before looking at the files.
        await Promise.race([stream.return(undefined as never).catch(() => undefined), $.clock.sleep(3_000)])
        break
      }
      if (piece.done) {
        code = piece.value?.code ?? null
        break
      }
      if (piece.value.stream === 'stderr') {
        stderr = (stderr + piece.value.text).slice(-2_000)
        continue
      }
      const lines = (pending + piece.value.text).split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) readLine(mind, line, progress)
    }
    if (pending) readLine(mind, pending, progress)
  } catch (err) {
    if (!run.isStopped) progress.errors.push(message(err))
  }
  progress.report = progress.report.trim()
  if (run.isStopped) return 'stopped'
  if (code === 0 && !progress.report && !progress.errors.length) progress.errors.push(`${mind.name} printed no answer. ${plain(stderr)}`.trim())
  if (code !== 0 && !progress.errors.length) progress.errors.push(plain(stderr) || `${mind.name} exited with code ${code}`)
  return progress.errors.length ? 'failed' : 'finished'
}

/** Prove the mind in use end to end: one harmless request in an empty temp folder. */
async function testMind($: EngineInterface): Promise<string> {
  const mind = await chosenMind($)
  if (typeof mind === 'string') return mind
  const made = await $.process.run(['mktemp', '-d', '-t', 'many-minds'])
  const cwd = made.stdout.trim()
  if (made.exitCode !== 0 || !cwd) return 'Could not make a temp folder for the test.'
  const run = newRun()
  state.current = run
  state.working = mind.name
  const progress = newProgress()
  const started = await $.clock.now()
  const limit = $.clock.after(TEST_MS, () => run.stop())
  $.ui.status(`Testing ${mind.name}`)
  try {
    const { argv, isConfined } = await command($, mind, cwd)
    const ended = await runMind($, mind, argv, cwd, 'Create a file named hello.txt in the current folder containing the word pineapple. Then say in one short sentence what you did.', run, progress)
    const took = duration(Math.round(((await $.clock.now()) - started) / 1000))
    if (ended === 'stopped') return `${mind.called}: stopped after ${took} with no answer. It may be waiting for a login or a permission; run its command by hand to see.`
    if (ended === 'failed') return `${mind.called} does not work yet: ${progress.errors.join('; ')}`
    const file = await $.fs.read(`${cwd}/hello.txt`).catch(() => '')
    const hands = /pineapple/i.test(file)
      ? 'It answered and it can write files.'
      : 'It answered but did not write the file, so it can only give advice. If it is an agent, it may need a flag that lets it work without asking.'
    const limits = mind.confinesItself || isConfined ? 'Its writes are limited to the folder.' : 'Nothing limits where it writes on this system.'
    return `${mind.called} works, in ${took}. ${hands} ${limits}\nIt said: ${progress.report.slice(0, 300)}`
  } finally {
    limit.cancel()
    $.ui.status(undefined)
    if (state.current === run) state.current = undefined
  }
}

// ---------- handing over ----------

/** Run the other mind to its end, then tell Claude. Not awaited by the hook that starts it. */
async function handOver($: EngineInterface, mind: Mind, brief: Brief): Promise<void> {
  if (state.current) return $.ui.toast(alreadyWorking())
  const run = newRun()
  state.current = run
  state.working = mind.name
  const progress = newProgress()
  const started = await $.clock.now()
  let tick: { cancel: () => void } | undefined
  const seconds = async () => Math.round(((await $.clock.now()) - started) / 1000)
  const show = async () =>
    $.ui.status(`${mind.name} is working, ${duration(await seconds())}${progress.doing ? `: ${progress.doing}` : ''} (/handoff stop)`)
  try {
    const { argv, isConfined } = await command($, mind, brief.cwd)
    const prompt = await redact($, handoffPrompt(brief, isConfined))
    const before = await snapshot($, brief.cwd)
    await show()
    tick = $.clock.every(2_000, () => void show())
    const ended = run.isStopped ? 'stopped' : await runMind($, mind, argv, brief.cwd, prompt, run, progress)

    const after = await snapshot($, brief.cwd)
    let files: string[] | undefined
    if (before && after) {
      const inRoot = [...progress.files].map((f) => (f.startsWith(`${after.root}/`) ? f.slice(after.root.length + 1) : f))
      files = [...new Set([...changedFiles(before, after), ...inRoot])].sort()
    }

    if (ended !== 'finished' && !progress.report && !files?.length) {
      // Nothing happened that Claude needs to know about.
      $.ui.log(ended === 'stopped' ? `${mind.name} stopped. No files changed.` : `${mind.name} failed: ${progress.errors.join('; ')}`)
      return
    }
    const text = claudeReport({
      mind,
      cwd: brief.cwd,
      declined: brief.declined,
      ...(brief.transcript === undefined ? { freshRequest: brief.request } : {}),
      ended,
      seconds: await seconds(),
      report: progress.report,
      errors: progress.errors,
      files,
      ...(before && after && before.head !== after.head ? { headMoved: `${before.head} to ${after.head}` } : {}),
    })
    // The work is done. The next line waits for Claude to be idle, which may take a while.
    tick.cancel()
    $.ui.status(undefined)
    state.current = undefined
    $.ui.toast(`${mind.name} ${ended}. Telling Claude.`)
    await $.prompt.submit({ text })
    state.isReportTurn = true
  } catch (err) {
    $.ui.log(`many-minds: ${message(err)}`)
  } finally {
    if (state.current === run) {
      tick?.cancel()
      $.ui.status(undefined)
      state.current = undefined
    }
  }
}

async function briefFromSession($: EngineInterface, declined: boolean, note?: string): Promise<Brief | string> {
  const messages = await conversation($)
  const why = await whyPrivate($, messages)
  if (why) {
    return `Not sent. This session touched private material (${why}), which stays here. /handoff fresh <request> sends only the words you type.`
  }
  const t = toTranscript(messages, declined)
  if (!t.request) return 'There is no request in this conversation to hand over yet.'
  return { cwd: await $.session.cwd(), declined, note, request: t.request, transcript: t.rows.join('\n\n'), isCut: t.isCut }
}

async function offer($: EngineInterface): Promise<void> {
  if (state.current) return
  const mind = await chosenMind($)
  if (typeof mind === 'string') return $.ui.log(`many-minds: ${mind}`)
  const why = await whyPrivate($, await conversation($))
  if (why) return $.ui.toast(`Claude declined. Not offering ${mind.name}: private material here (${why}).`, { timeoutMs: 8_000 })
  const isLoose = !mind.confinesItself && (await $.session.info()).platform !== 'macos'
  const handIt = `Hand it to ${mind.name}`
  // Rejects when dismissed, which is a no.
  const answer = await $.ui
    .ask(
      `Claude declined this one. Hand it, with this conversation, to ${mind.called}?${isLoose ? ' Nothing limits where it can write.' : ''}`,
      { header: 'Handoff', options: [handIt, NOT_NOW] },
    )
    .catch(() => NOT_NOW)
  if (answer !== handIt) return
  const brief = await briefFromSession($, true)
  if (typeof brief === 'string') return $.ui.log(brief)
  // The mind that was named in the question, whatever has been chosen since.
  await handOver($, mind, brief)
}

export const register: Register = (on) => {
  on('session.start', async ($, e, next) => {
    state.isInteractive = e.isInteractive
    await $.command.register({
      name: 'handoff',
      description: 'Hand the last request to another mind on this machine (Codex unless you choose), then tell Claude what it did',
      argumentHint: '[note] | fresh <request> | stop | use <mind> | test',
    })
    return next(e)
  })

  // Remember private material as it is touched: a later compaction can drop the call from the transcript.
  on('tool.call', async ($, e, next) => {
    const { tool, ...input } = e as { tool: string } & Record<string, unknown>
    const house = await readRules($)
    const why = typeof house === 'string' ? undefined : privateReason(house, tool, input)
    if (why) {
      const key = await markKey($)
      if (!state.privateIn.has(key)) {
        state.privateIn.set(key, why)
        await $.store.set(key, why)
      }
    }
    return next(e)
  }).catch(($, e, next) => next(e)) // This only takes notes: it never stands in a tool's way.

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined) return result
    if (state.isReportTurn) {
      state.isReportTurn = false
      state.lastDeclined = false
      return result
    }
    state.lastDeclined = e.reason === 'refusal'
    if (e.reason === 'answer' && mayBeRefusal(e.answer)) {
      const verdict = await $.model
        .complete({ model: 'haiku', prompt: judgePrompt(e.answer), maxTokens: 16, timeoutMs: 15_000 })
        .catch(() => undefined)
      state.lastDeclined = !!verdict?.isAnswered && isRefusalVerdict(verdict.text)
    }
    if (state.lastDeclined && state.isInteractive) void offer($).catch((err) => $.ui.log(`many-minds: ${message(err)}`))
    return result
  })

  on('command.run', { command: 'handoff' }, async ($, e) => {
    const args = e.args.trim()
    // The operator's own words about the plugin stay out of Claude's context.
    const say = (text: string) => ({ text, isTextDisplayOnly: true as const })

    if (args === 'stop') {
      const run = state.current
      if (!run) return say('Nobody is working on anything.')
      run.stop()
      return say(`Stopping ${state.working}.`)
    }
    if (args === 'use' || args.startsWith('use ')) return say(await useMind($, args.slice('use'.length).trim()))
    if (state.current) return say(alreadyWorking())
    if (args === 'test') return say(await testMind($))

    const mind = await chosenMind($)
    if (typeof mind === 'string') return say(`Not sent. ${mind}`)

    let brief: Brief | string
    if (/^fresh\b/.test(args)) {
      const request = args.slice('fresh'.length).trim()
      const cwd = await $.session.cwd()
      const house = await readRules($)
      if (!request) brief = 'Type the request after "fresh".'
      else if (typeof house === 'string') brief = `Not sent. ${house}`
      else if (isPrivateFolder(house, cwd)) brief = `Not sent. ${cwd} is private, and ${mind.name} would be working in it.`
      else brief = { cwd, request, declined: false }
    } else {
      brief = await briefFromSession($, state.lastDeclined, args || undefined)
    }
    if (typeof brief === 'string') return say(brief)
    void handOver($, mind, brief)
    return say(`Handed to ${mind.name}. Claude hears about it when ${mind.name} ends.`)
  })
}
