// Home page "How it works": your tests ⇄ daemon → your app, with where each part runs.
// Left to right from md up; stacked top to bottom on narrow screens.

type Dir = 'forward' | 'back'

const LINE = 'var(--text-muted)'

function Box({ title, sub, bg, fg, border }: { title: string; sub?: string; bg: string; fg: string; border?: string }) {
  return (
    <div
      className="flex flex-col items-center justify-center text-center rounded-xl px-4 py-6 md:min-h-[128px]"
      style={{ background: bg, color: fg, border: border ?? 'none', boxShadow: '0 4px 14px rgba(0, 0, 0, 0.12)' }}
    >
      <div className="text-xl font-bold leading-tight">{title}</div>
      {sub && <div className="mt-1.5 text-sm opacity-90">{sub}</div>}
    </div>
  )
}

/** Where a part runs, under its box or boundary */
function Place({ children }: { children: string }) {
  return (
    <div className="mt-3 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
      {children}
    </div>
  )
}

/** One arrow with its label. Horizontal from md up, vertical below. */
function Arrow({ dir, label }: { dir: Dir; label: string }) {
  const head = (rotate: number) => (
    <svg width="12" height="12" viewBox="0 0 12 12" className="flex-shrink-0" style={{ transform: `rotate(${rotate}deg)` }} aria-hidden>
      <path d="M1 1 L11 6 L1 11 Z" fill={LINE} />
    </svg>
  )
  return (
    <>
      {/* Horizontal */}
      <div className="hidden md:flex flex-col items-stretch">
        <div className="text-sm font-medium text-center mb-1" style={{ color: 'var(--text-strong)' }}>{label}</div>
        <div className="flex items-center">
          {dir === 'back' && head(180)}
          <div className="flex-1" style={{ borderTop: `2px solid ${LINE}` }} />
          {dir === 'forward' && head(0)}
        </div>
      </div>
      {/* Vertical */}
      <div className="flex md:hidden items-center gap-2">
        <div className="flex flex-col items-center h-12">
          {dir === 'back' && head(-90)}
          <div className="flex-1" style={{ borderLeft: `2px solid ${LINE}` }} />
          {dir === 'forward' && head(90)}
        </div>
        <div className="text-sm font-medium" style={{ color: 'var(--text-strong)' }}>{label}</div>
      </div>
    </>
  )
}

export default function HowItWorksDiagram() {
  return (
    <div className="grid grid-cols-1 md:grid-cols-[1fr_1.3fr_2.6fr] items-center gap-4 md:gap-0">
      {/* Your computer */}
      <div>
        <Box title="Your tests" sub="TypeScript, Vitest" bg="#2596be" fg="#ffffff" />
        <Place>your machine</Place>
      </div>

      {/* The connection: open once for the whole run, carries both directions. Only arrows, so it
          doesn't read as a fourth part */}
      <div className="flex flex-col items-center md:items-stretch md:px-4 md:pb-8">
        <div className="text-sm font-semibold text-center mb-2" style={{ color: 'var(--accent)' }}>
          one live connection
        </div>
        <div className="flex md:flex-col justify-center gap-6 md:gap-3">
          <Arrow dir="forward" label="taps, typing" />
          <Arrow dir="back" label="every UI change" />
        </div>
      </div>

      {/* The device: the daemon runs next to your app */}
      <div>
        <div className="rounded-2xl p-4" style={{ border: '2px dashed var(--border-strong)' }}>
          <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-3 md:gap-0">
            <Box title="Tetrip daemon" bg="#e0774f" fg="#ffffff" />
            <div className="flex justify-center md:px-4 md:min-w-[96px] md:block">
              <Arrow dir="forward" label="drives" />
            </div>
            <Box title="Your app" bg="var(--bg-muted)" fg="var(--text-strong)" border="1px solid var(--border)" />
          </div>
        </div>
        <Place>Android device or emulator</Place>
      </div>
    </div>
  )
}
