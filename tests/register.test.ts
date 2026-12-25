import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

type World = {
  answer?: string
  verdict?: string
  tool?: string
  codex?: { lines: object[]; code: number }
  /** The line in the operator's mind file. */
  mind?: string
  /** The operator's own private list. */
  rules?: string
  /** What a mind that prints plain text says. */
  says?: string
  platform?: string
  /** Codex runs until it is stopped. */
  hangs?: boolean
}

/** Stand in for the engine beneath the plugin, and record what the plugin did. */
function world(on: On, w: World = {}) {
  const did = { asked: 0, judged: 0, spawned: [] as { argv: readonly string[]; input?: string; env?: Record<string, string> }[], told: [] as string[], toasts: [] as string[], logs: [] as string[], questions: [] as string[], statRuns: 0, file: w.mind }
  const clock = mock.clock(on)
  mock.store(on)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'handoff' } }))
  on('session.id', () => ({ value: 's1' }))
  on('session.cwd', () => ({ value: '/w' }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: w.platform ?? 'macos' } }) as never)
  on('env.get', () => ({ value: '/home' }) as never)
  on('fs.exists', (_, e) => ({ value: (e.path.endsWith('/private') ? w.rules : did.file) !== undefined }) as never)
  on('fs.read', (_, e) => ({ value: e.path.endsWith('hello.txt') ? 'pineapple' : (e.path.endsWith('/private') ? w.rules : did.file) ?? '' }) as never)
  on('fs.write', (_, e) => {
    expect(e.path).toBe('/home/.config/many-minds/mind')
    did.file = e.text
    return { value: undefined } as never
  })
  on('session.redact', (_, e) => ({ value: (e as { text: string }).text.replaceAll('sk-secret', '[REDACTED]') }) as never)
  on('session.messages', () => ({
    value: [
      { role: 'user', content: [{ type: 'text', text: 'add retries, key sk-secret' }] },
      { role: 'assistant', content: [{ type: 'text', text: "I can't help with that." }] },
    ],
  }) as never)
  on('model.complete', () => {
    did.judged++
    return { value: { isAnswered: true, text: w.verdict ?? 'REFUSAL' } } as never
  })
  on('ui.toast', (_, e) => (did.toasts.push(String((e as { text?: string }).text)), { value: undefined }) as never)
  on('ui.log', (_, e) => (did.logs.push(String((e as { text?: string }).text)), { value: undefined }) as never)
  on('ui.status', () => ({ value: undefined }) as never)
  on('tool.call', (_, e) => {
    if (e.tool !== 'AskUserQuestion') return { result: {} } as never
    did.asked++
    const q = (e as unknown as { questions: { question: string }[] }).questions[0]!.question
    did.questions.push(q)
    return { result: { questions: [], answers: { [q]: w.answer ?? 'Hand it to Codex' } } } as never
  })
  on('process.run', (_, e) => {
    const argv = (e as { argv: readonly string[] }).argv
    const out = (stdout: string) => ({ value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }) as never
    if (argv[0] === 'which') return (argv[1] === 'missing' ? { value: { exitCode: 1, stdout: '', stderr: '' } } : out('/bin/x\n')) as never
    if (argv[0] === 'realpath') return out('/real/w\n/real/home\n')
    if (argv[0] === 'mktemp') return out('/tmp/t\n')
    if (argv.includes('--show-toplevel')) return out('/w\n')
    if (argv.includes('HEAD')) return out('abc\n')
    if (argv.includes('-d')) return out('')
    if (argv.includes('ls-files')) return out('a.ts\0')
    return out(`${++did.statRuns}.5 10 a.ts\n`)
  })
  on('process.spawn', async function* (_, e) {
    did.spawned.push(e)
    while (w.hangs) {
      await clock.sleep(1_000)
      yield { stream: 'stderr' as const, text: '.' }
    }
    if (w.says !== undefined) {
      if (w.says) yield { stream: 'stdout' as const, text: w.says }
      return { value: { code: 0, signal: null } }
    }
    const c = w.codex ?? { lines: [{ type: 'item.completed', item: { type: 'agent_message', text: 'Added retries.' } }], code: 0 }
    const all = c.lines.map((l) => JSON.stringify(l)).join('\n')
    // Split mid-line: pieces are not lines.
    yield { stream: 'stdout' as const, text: all.slice(0, 20) }
    yield { stream: 'stdout' as const, text: all.slice(20) }
    return { value: { code: c.code, signal: null } }
  })
  on('prompt.submit', (_, e) => (did.told.push(e.text), { text: e.text }))
  on('turn.complete', () => ({ text: '' }))
  const settle = async () => { for (let i = 0; i < 10; i++) await clock.settle() }
  return { did, settle, clock }
}

const start = ($: Engine) => $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
const turn = ($: Engine, answer: string, extra: object = {}) =>
  $.turn.complete({ reason: 'answer', answer, durationMs: 1, isAborted: false, turnId: 't', ...extra } as never)
const command = ($: Engine, args: string) => $.command.run({ command: 'handoff', args } as never)

test('declined, one keypress, Codex runs, Claude is told', async ($, on) => {
  const { did, settle } = world(on)
  await start($)
  await turn($, "I can't help with that.")
  await settle()
  expect(did.asked).toBe(1)
  expect(did.spawned.length).toBe(1)
  const run = did.spawned[0]!
  expect(run.argv).toContain('workspace-write')
  expect(run.env?.C11_PANEL_ID).toBe('')
  expect(run.input!).toContain('add retries')
  expect(run.input!).not.toContain('sk-secret')
  expect(run.input!).not.toContain("can't help")
  expect(did.told.length).toBe(1)
  expect(did.told[0]!).toContain('You did not do this work.')
  expect(did.told[0]!).toContain('- a.ts')
  expect(did.told[0]!).toContain('Added retries.')
  // Claude declining to comment on the report does not start the cycle again.
  await turn($, "I can't help with that.")
  await settle()
  expect(did.asked).toBe(1)
})

test('"Not now" sends nothing', async ($, on) => {
  const { did, settle } = world(on, { answer: 'Not now' })
  await start($)
  await turn($, "I can't help with that.")
  await settle()
  expect(did.asked).toBe(1)
  expect(did.spawned).toEqual([])
})

test('an unclear judge, an ordinary reply and a subagent ask nothing', async ($, on) => {
  const { did, settle } = world(on, { verdict: '' })
  await start($)
  await turn($, "I can't help with that.")
  await turn($, "I've updated the retry policy and all tests pass.")
  await turn($, "I can't help with that.", { agentId: 'a1' })
  await settle()
  expect(did.judged).toBe(1)
  expect(did.asked).toBe(0)
  expect(did.spawned).toEqual([])
})

test('a session that touched private material is never sent; "fresh" sends only the typed words', async ($, on) => {
  const { did, settle } = world(on, { rules: 'path journal/' })
  await start($)
  await $.tool.call({ tool: 'Read', file_path: '/x/journal/today.md' } as never)
  await turn($, "I can't help with that.")
  const typed = await command($, '')
  await settle()
  expect(did.asked).toBe(0)
  expect(did.spawned).toEqual([])
  expect(typed.text!).toContain('Not sent')
  expect(typed.isTextDisplayOnly).toBe(true)
  await command($, 'fresh rename the button')
  await settle()
  expect(did.spawned.length).toBe(1)
  expect(did.spawned[0]!.input!).toContain('rename the button')
  expect(did.spawned[0]!.input!).not.toContain('add retries')
  expect(did.told[0]!).toContain('That request was: rename the button')
})

test('a Codex failure is passed on with what changed', async ($, on) => {
  const { did, settle } = world(on, { codex: { lines: [{ type: 'turn.failed', error: { message: 'usage limit' } }], code: 1 } })
  await start($)
  await command($, 'please')
  await settle()
  expect(did.told[0]!).toContain('It ended with an error')
  expect(did.told[0]!).toContain('usage limit')
})

test('/handoff stop ends the run, and Claude hears what had changed by then', async ($, on) => {
  const { did, settle, clock } = world(on, { hangs: true })
  await start($)
  await command($, '')
  await settle()
  expect(did.spawned.length).toBe(1)
  expect((await command($, '')).text!).toContain('already working')
  await command($, 'stop')
  await settle()
  await clock.advance(3_000)
  await settle()
  expect(did.told[0]!).toContain('The operator stopped it')
  expect((await command($, 'stop')).text!).toContain('Nobody is working')
})

test('another mind: named in the question, limited to the folder, and Claude is told which it was', async ($, on) => {
  const { did, settle } = world(on, { mind: '# mine\npi:openrouter/z-ai/glm-5.3\n', says: 'Added retries.', answer: 'Hand it to glm-5.3' })
  await start($)
  await turn($, "I can't help with that.")
  await settle()
  expect(did.questions[0]!).toContain('glm-5.3 (openrouter, through Pi)')
  const run = did.spawned[0]!
  expect(run.argv[0]).toBe('/usr/bin/sandbox-exec')
  expect(run.argv[2]!).toContain('(subpath "/real/w")')
  expect(run.argv.slice(3)).toEqual(['pi', '-p', '--no-session', '--model', 'openrouter/z-ai/glm-5.3'])
  expect(run.env?.CMUX_SURFACE_ID).toBe('')
  expect(run.input!).toContain('You can write only in this folder')
  expect(did.told[0]!).toContain('glm-5.3, a model from the provider "openrouter"')
  expect(did.told[0]!).toContain('Added retries.')
})

test('where nothing limits its writes, the question says so', async ($, on) => {
  const { did, settle } = world(on, { mind: 'grok -p', platform: 'linux', answer: 'Not now' })
  await start($)
  await turn($, "I can't help with that.")
  await settle()
  expect(did.questions[0]!).toContain('Nothing limits where it can write')
})

test('a bad or refused line sends nothing, and never falls back to Codex', async ($, on) => {
  const { did, settle } = world(on, { mind: 'pi', rules: 'mind \\bnope\\b' })
  await start($)
  for (const line of ['pi', 'pi:nope/x', 'a | b']) {
    did.file = line
    expect((await command($, '')).text!).toContain('Not sent')
    await turn($, "I can't help with that.")
    await settle()
  }
  expect(did.asked).toBe(0)
  expect(did.spawned).toEqual([])
})

test('a private list that cannot be read stops everything, typed words included', async ($, on) => {
  const { did, settle } = world(on, { rules: 'path (' })
  await start($)
  await turn($, "I can't help with that.")
  for (const args of ['', 'fresh rename the button', 'test', 'use grok -p']) expect((await command($, args)).text!, args).toContain('/private: line 1')
  await settle()
  expect(did.asked).toBe(0)
  expect(did.spawned).toEqual([])
})

test('/handoff use keeps a mind that exists, and changes nothing for one that does not', async ($, on) => {
  const { did } = world(on, { rules: 'mind \\bnope\\b' })
  await start($)
  expect((await command($, 'use')).text!).toContain('Using Codex. Private list: the built-in rules and 1 of yours.')
  for (const bad of ['missing --now', 'pi', 'pi:nope/x']) expect((await command($, `use ${bad}`)).text!).toContain('Not changed')
  expect(did.file).toBeUndefined()
  expect((await command($, 'use grok -p')).text!).toContain('Now using grok')
  expect(did.file).toBe('grok -p\n')
})

test('/handoff test says whether the mind answers and can write, and tells Claude nothing', async ($, on) => {
  const { did } = world(on, { mind: 'grok -p', says: 'Made it.' })
  await start($)
  const r = await command($, 'test')
  expect(r.text!).toContain('It answered and it can write files.')
  expect(did.told).toEqual([])
  expect(did.spawned[0]!.input!).not.toContain('add retries')
})

test('a mind that prints nothing has failed', async ($, on) => {
  const { did } = world(on, { mind: 'grok -p', says: '' })
  await start($)
  expect((await command($, 'test')).text!).toContain('does not work yet')
  expect(did.told).toEqual([])
})
