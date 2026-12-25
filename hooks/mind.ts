/**
 * The other mind: who a request is handed to, from one line of text.
 *
 *   codex                      Codex, on its own default model
 *   codex:<model>              Codex on a named model
 *   pi:<provider>/<model>      any model the Pi coding agent can reach
 *   opencode:<provider>/<model>  the same, through OpenCode
 *   <command> [arguments]      anything that reads a prompt on standard input and prints its answer
 *
 * To give another agent a short name, add a case to `parseMind`.
 */

export type Mind = {
  /** The line it was made from. */
  spec: string
  /** What the operator and Claude see it called. */
  name: string
  /** Its name in the question, with who receives the conversation where the name does not say. */
  called: string
  /** How Claude is told about it, after the name. */
  description: string
  /** Its command, headless in `cwd`. The prompt arrives on standard input. */
  argv: (cwd: string) => string[]
  /** It limits its own writes to the folder. The others are limited from outside (`confine`). */
  confinesItself: boolean
  /** How to read what it prints. */
  output: 'codex-json' | 'text'
}

export const DEFAULT_MIND = 'codex'

const MODEL = /^[^\s/-][^\s/]*\/[^\s-]\S*$/

export const MIND_FORMS =
  'codex, codex:<model>, pi:<provider>/<model>, opencode:<provider>/<model>, or a command that reads a prompt on standard input and prints its answer'

/** The mind a line names, or why it names none. */
export function parseMind(line: string): Mind | string {
  const spec = line.trim()
  const codex = /^codex(?::([^\s-]\S*))?$/.exec(spec)
  if (codex) {
    const model = codex[1]
    return {
      spec,
      name: 'Codex',
      called: model ? `Codex (${model})` : 'Codex',
      description: `OpenAI's coding agent${model ? `, running ${model}` : ''}`,
      argv: (cwd) => ['codex', 'exec', '--json', '-s', 'workspace-write', '--skip-git-repo-check', '-C', cwd, ...(model ? ['-m', model] : []), '-'],
      confinesItself: true,
      output: 'codex-json',
    }
  }

  const harness = /^(pi|opencode)(?::(.*))?$/.exec(spec)
  if (harness) {
    const [, tool, model = ''] = harness
    // Always named: a harness's own default can change, and the name says who gets the conversation.
    if (!MODEL.test(model)) return `Name the model too: ${tool}:<provider>/<model>. "${tool === 'pi' ? 'pi --list-models' : 'opencode models'}" lists them.`
    const title = tool === 'pi' ? 'Pi' : 'OpenCode'
    const provider = model.slice(0, model.indexOf('/'))
    const name = model.slice(model.lastIndexOf('/') + 1)
    return {
      spec,
      name,
      called: `${name} (${provider}, through ${title})`,
      description: `a model from the provider "${provider}", run by the ${title} coding agent`,
      argv: () => tool === 'pi'
        ? ['pi', '-p', '--no-session', '--model', model]
        // Without --standalone a background server does the work, outside any limit on this process.
        : ['opencode', 'run', '--standalone', '--auto', '-m', model],
      confinesItself: false,
      output: 'text',
    }
  }

  const argv = splitCommand(spec)
  if (typeof argv === 'string') return argv
  if (/^(codex|pi|opencode)(:|$)/.test(argv[0]!)) return `Write it as one of: ${MIND_FORMS}.`
  const name = argv[0]!.slice(argv[0]!.lastIndexOf('/') + 1).replace(/\.\w+$/, '') || argv[0]!
  return {
    spec,
    name,
    called: `${name} (the command: ${spec})`,
    description: `another system on this machine, started with the command: ${spec}`,
    argv: () => argv,
    confinesItself: false,
    output: 'text',
  }
}

/** Split a command into words, quotes respected. No shell runs it, so shell syntax is refused. */
export function splitCommand(line: string): string[] | string {
  const words: string[] = []
  let rest = line.trim()
  if (!rest) return `Name a mind: ${MIND_FORMS}.`
  while (rest) {
    const m = /^(?:"([^"]*)"|'([^']*)'|([^\s"'|&;<>$`]+))+/.exec(rest)
    if (!m) return 'That needs a shell (a pipe, a variable or an unclosed quote). Put it in a script and name the script.'
    words.push(m[0].replace(/"([^"]*)"|'([^']*)'/g, (_, a, b) => a ?? b))
    const after = rest.slice(m[0].length)
    if (after && !/^\s/.test(after)) return 'That needs a shell (a pipe, a variable or an unclosed quote). Put it in a script and name the script.'
    rest = after.trim()
  }
  return words
}

// ---------- keeping it in the folder ----------

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\/-]/g, (c) => (c === '/' ? '/' : c === '-' ? '-' : `\\${c}`))
const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

/**
 * The same limit Codex sets itself, for a mind that has none, by macOS's own sandbox: write in the
 * folder (not its .git), temp folders, and the mind's own settings and caches. Reading and the
 * network are open. `cwd` and `home` must be real paths, with no links in them.
 */
export function confine(argv: readonly string[], cwd: string, home: string): string[] {
  const own = escapeRegex(argv[0]!.slice(argv[0]!.lastIndexOf('/') + 1))
  const h = escapeRegex(home)
  const profile = [
    '(version 1)',
    '(allow default)',
    '(deny file-write*)',
    '(allow file-write*',
    `  (subpath ${quote(cwd)}) (subpath "/dev") (subpath "/private/tmp") (subpath "/private/var/folders")`,
    `  (regex ${quote(`^${h}/\\.(config/|cache/|local/share/|local/state/)?${own}([/.]|$)`)})`,
    `  (regex ${quote(`^${h}/Library/(Caches|Application Support)/${own}(/|$)`)}))`,
    `(deny file-write* (subpath ${quote(`${cwd}/.git`)}))`,
  ].join('\n')
  return ['/usr/bin/sandbox-exec', '-p', profile, ...argv]
}

// ---------- what it prints ----------

export type Progress = { report: string; errors: string[]; files: Set<string>; doing: string }
export const newProgress = (): Progress => ({ report: '', errors: [], files: new Set(), doing: '' })

const REPORT_CHARS = 40_000
const TERMINAL_CODES = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\r/g

export function readLine(mind: Mind, line: string, p: Progress): void {
  if (mind.output === 'codex-json') return readCodexEvent(line, p)
  const text = line.replace(TERMINAL_CODES, '')
  // Everything it prints is the report; of a long one, the end is kept.
  p.report = `${p.report}${text}\n`.slice(-REPORT_CHARS)
  if (text.trim()) p.doing = text.trim().slice(0, 60)
}

/** `codex exec --json`: one event a line. */
function readCodexEvent(line: string, p: Progress): void {
  let e: { type?: string; message?: string; error?: { message?: string }; item?: Record<string, unknown> }
  try {
    e = JSON.parse(line)
  } catch {
    return
  }
  if (e.type === 'error' || e.type === 'turn.failed') p.errors.push(e.error?.message ?? e.message ?? 'unknown error')
  const item = e.item
  if (!item) return
  if (item.type === 'command_execution' && e.type === 'item.started') {
    p.doing = String(item.command).replace(/^\S*sh -lc /, '').replace(/\s+/g, ' ').slice(0, 60)
  }
  if (item.type === 'agent_message' && e.type === 'item.completed') {
    // The last message is the report; earlier ones are commentary and are replaced.
    p.report = String(item.text ?? '')
    p.doing = 'writing'
  }
  if (item.type === 'file_change' && Array.isArray(item.changes)) {
    for (const c of item.changes as { path?: string }[]) if (c.path) p.files.add(c.path)
  }
}
