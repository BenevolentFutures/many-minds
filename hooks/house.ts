/**
 * What never leaves this machine. A session that touches anything matched here is never handed over.
 *
 * The rules below ship with the plugin. The operator's own go in ~/.config/many-minds/private, one a
 * line: a kind, a space, and a regular expression (case is ignored; # starts a comment):
 *
 *   path     notes/journal      a file path, or that text in a shell command
 *   command  ^\s*himalaya\b     a shell command
 *   tool     calendar           a tool's name
 *   skill    ^inbox$            a skill's name
 *   mind     deepseek           a mind never to use, matched against the line that names it
 *
 * They add to the built-in rules. A line that cannot be read stops every handoff until it is fixed.
 */

const KINDS = ['path', 'command', 'tool', 'skill', 'mind'] as const
type Kind = (typeof KINDS)[number]
export type House = Record<Kind, RegExp[]> & { own: number }

const BUILT_IN: Record<Kind, RegExp[]> = {
  path: [
    /(^|[\s"'=/~])\.(ssh|gnupg|aws|netrc|password-store)\b/i,
    /\/Library\/(Mail|Messages|Keychains)\b/i,
    /\.claude\/projects\/[^\s"']*\/memory\b/i,
  ],
  command: [],
  tool: [/calendar|mail/i],
  skill: [],
  mind: [],
}

/** The built-in rules with the operator's own, or what is wrong with theirs. */
export function readHouse(text: string): House | string {
  const house: House = { ...(Object.fromEntries(KINDS.map((k) => [k, [...BUILT_IN[k]]])) as Record<Kind, RegExp[]>), own: 0 }
  for (const [i, raw] of text.split('\n').entries()) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const m = /^(\w+)\s+(.+)$/.exec(line)
    const kind = KINDS.find((k) => k === m?.[1])
    if (!m || !kind) return `line ${i + 1} must start with one of: ${KINDS.join(', ')}`
    try {
      house[kind].push(new RegExp(m[2]!, 'i'))
    } catch {
      return `line ${i + 1} is not a valid regular expression`
    }
    house.own++
  }
  return house
}

export const matchAny = (rules: readonly RegExp[], text: string): string | undefined => {
  for (const r of rules) {
    const hit = r.exec(text)
    if (hit) return hit[0].trim() || r.source
  }
  return undefined
}
