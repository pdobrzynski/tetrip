/** `NotificationManager.IMPORTANCE_*` by value. */
const IMPORTANCE = ['none', 'min', 'low', 'default', 'high', 'max'] as const

export type NotificationImportance = (typeof IMPORTANCE)[number] | 'unspecified'

/** A notification currently posted on the device (from `device.listNotifications()`). */
export interface NotificationInfo {
  /** The system's key, `user|package|id|tag|uid`. */
  key: string
  packageName: string
  id: number
  tag: string | null
  channel: string | null
  /** The channel's importance: `'high'` and `'max'` show as heads-up, `'low'` and `'min'` stay silent. */
  importance: NotificationImportance
  title: string | null
  text: string | null
  /** Ongoing notifications (`FLAG_ONGOING_EVENT`) cannot be swiped away. */
  ongoing: boolean
}

const FLAG_ONGOING_EVENT = 0x2

/**
 * The summary the system adds when it groups an app's notifications itself:
 * tagged `ranker_group` up to Android 15, `<user>|<package>|g:<section>` from Android 16.
 */
function isAutogroupSummary(tag: string | null): boolean {
  return tag === 'ranker_group' || (tag !== null && /^\d+\|[^|]+\|g:/.test(tag))
}

/**
 * Parses `dumpsys notification --noredact`: the records under "Notification
 * List:" (posted notifications; enqueued, snoozed and historical ones are
 * left out), without the summaries the system adds when it auto-groups them.
 */
export function parseNotifications(output: string): NotificationInfo[] {
  const lines = output.split(/\r?\n/)
  const start = lines.findIndex((l) => /^\s*Notification List:\s*$/.test(l))
  if (start < 0) return []
  const indent = lines[start]!.search(/\S/)
  // The next section header ("  Enqueued Notification List:"); unindented lines
  // can also be continuations of multi-line notification text.
  const nextSection = new RegExp(`^ {0,${indent}}\\S[^=()]*:\\s*$`)

  const blocks: string[][] = []
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i]!
    if (nextSection.test(line)) break
    if (/^\s*NotificationRecord\(/.test(line)) blocks.push([line])
    else blocks[blocks.length - 1]?.push(line)
  }

  const result: NotificationInfo[] = []
  for (const block of blocks) {
    const info = parseRecord(block)
    if (info && !isAutogroupSummary(info.tag)) result.push(info)
  }
  return result
}

function parseRecord(block: string[]): NotificationInfo | null {
  const header = block[0]!
  const field = (name: string) => new RegExp(`[ (]${name}=([^ )]*)`).exec(header)?.[1]
  const pkg = field('pkg')
  const id = field('id')
  if (!pkg || id === undefined) return null
  const tag = field('tag')
  const importance = parseInt(field('importance') ?? '', 10)
  const flags = /^\s*flags=(\S+)/m.exec(block.join('\n'))?.[1]
  const key = /key=(\S+?):? Notification\(/.exec(header)?.[1] ?? field('key') ?? ''
  return {
    key,
    packageName: pkg,
    id: parseInt(id, 10),
    tag: tag === undefined || tag === 'null' ? null : tag,
    channel: /Notification\(channel=([^ )]+)/.exec(header)?.[1] ?? null,
    importance: IMPORTANCE[importance] ?? 'unspecified',
    title: extra(block, 'android.title'),
    text: extra(block, 'android.text'),
    ongoing: flags !== undefined && isOngoing(flags),
  }
}

/** `flags=0x62` up to Android 15, `flags=AUTO_CANCEL|ONGOING_EVENT` from Android 16. */
function isOngoing(flags: string): boolean {
  if (/^0x[0-9a-f]+$/i.test(flags)) return (parseInt(flags, 16) & FLAG_ONGOING_EVENT) !== 0
  return flags.split('|').includes('ONGOING_EVENT')
}

/**
 * A `CharSequence` extra, printed as `android.title=String (Order shipped)`.
 * The value may span lines; redacted values (`String [length=13]`, without
 * `--noredact`) and `null` give null.
 */
function extra(block: string[], name: string): string | null {
  const i = block.findIndex((l) => l.trimStart().startsWith(`${name}=`))
  if (i < 0) return null
  let value = block[i]!.trimStart().slice(name.length + 1)
  const open = /^\w+ \(/.exec(value)
  if (!open) return null
  value = value.slice(open[0].length)
  for (let j = i + 1; !value.endsWith(')') && j < block.length; j++) value += `\n${block[j]}`
  return value.endsWith(')') ? value.slice(0, -1) : value
}

/** `am broadcast` output: `Broadcast completed: result=1, data="posted"`. */
export function parseBroadcastResult(output: string): { code: number; data: string | null } | null {
  const m = /Broadcast completed: result=(-?\d+)(?:, data="((?:[^"\\]|\\.)*)")?/.exec(output)
  if (!m) return null
  return { code: parseInt(m[1]!, 10), data: m[2] ?? null }
}

/** `Intent.FLAG_INCLUDE_STOPPED_PACKAGES`: without it a force-stopped app gets no broadcasts. */
export const FLAG_INCLUDE_STOPPED_PACKAGES = 0x20
