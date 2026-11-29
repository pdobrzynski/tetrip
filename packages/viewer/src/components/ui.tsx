import { useSyncExternalStore } from 'react'
import type { StepType } from '../types'
import { getTheme, setTheme, subscribeTheme } from '../theme'

/** Step colors, shared by the step list and the timeline; theme variables so both themes stay legible. */
export const STEP_COLOR: Record<StepType, string> = {
  action: 'var(--color-accent)',
  nav: 'var(--color-pass)',
  perm: 'var(--color-warn)',
  system: 'var(--color-purple)',
  net: 'var(--color-net)',
  failure: 'var(--color-fail)',
}

/** A translucent tint of a color, for chip and icon backgrounds. */
export function tint(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`
}

export function Tabs({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div className="t-tabs" style={style}>
      {children}
    </div>
  )
}

export function Tab({
  active,
  onClick,
  count,
  title,
  trailing,
  children,
}: {
  active: boolean
  onClick: () => void
  count?: number
  title?: string
  /** After the count, such as a caret. */
  trailing?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <button className="t-tab" data-active={active} onClick={onClick} title={title}>
      {children}
      {count !== undefined && count > 0 && <span className="t-count">{count}</span>}
      {trailing}
    </button>
  )
}

export function Pill({
  active,
  onClick,
  small,
  children,
}: {
  active: boolean
  onClick: () => void
  small?: boolean
  children: React.ReactNode
}) {
  return (
    <button className={small ? 't-pill t-pill-sm' : 't-pill'} data-active={active} onClick={onClick}>
      {children}
    </button>
  )
}

export function Button({
  variant,
  small,
  icon,
  active,
  className,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost'
  small?: boolean
  icon?: boolean
  active?: boolean
}) {
  const classes = ['t-btn', variant && `t-btn-${variant}`, small && 't-btn-sm', icon && 't-btn-icon', className]
  return <button className={classes.filter(Boolean).join(' ')} data-active={active} {...rest} />
}

export function Dot({ color, size = 8 }: { color: string; size?: number }) {
  return (
    <span
      style={{
        width: size,
        height: size,
        borderRadius: '50%',
        background: color,
        flexShrink: 0,
        display: 'inline-block',
      }}
    />
  )
}

/** `● Passed` - a test's outcome, as a bordered pill. */
export function StatusBadge({ status }: { status: string | undefined }) {
  const color = status === 'fail' ? 'var(--color-fail)' : status === 'pass' ? 'var(--color-pass)' : 'var(--color-muted)'
  const label = status === 'fail' ? 'Failed' : status === 'pass' ? 'Passed' : (status ?? 'Unknown')
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 6,
        height: 24,
        padding: '0 10px',
        borderRadius: 999,
        fontSize: 12,
        fontWeight: 500,
        color: 'var(--color-text-strong)',
        background: tint(color, 8),
        border: `1px solid ${tint(color, 30)}`,
      }}
    >
      <Dot color={color} size={7} />
      {label}
    </span>
  )
}

/** A small figure in the header: label above, value below. */
export function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div
      style={{
        minWidth: 92,
        padding: '8px 12px',
        background: 'var(--color-surface)',
        border: '1px solid var(--color-border)',
        borderRadius: 10,
        boxShadow: 'var(--shadow-sm)',
      }}
    >
      <div style={{ fontSize: 11, color: 'var(--color-muted)', whiteSpace: 'nowrap' }}>{label}</div>
      <div
        style={{
          fontSize: 16,
          fontWeight: 600,
          marginTop: 2,
          color: 'var(--color-text-strong)',
          fontVariantNumeric: 'tabular-nums',
          whiteSpace: 'nowrap',
        }}
      >
        {value}
      </div>
    </div>
  )
}

/** Uppercase section label, as in the sidebar's groups. */
export function Eyebrow({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: '.06em',
        textTransform: 'uppercase',
        color: 'var(--color-muted)',
        ...style,
      }}
    >
      {children}
    </div>
  )
}

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribeTheme, getTheme)
  const next = theme === 'dark' ? 'light' : 'dark'
  return (
    <Button variant="ghost" icon onClick={() => setTheme(next)} title={`Switch to ${next} theme`}>
      {theme === 'dark' ? (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
        </svg>
      )}
    </Button>
  )
}
