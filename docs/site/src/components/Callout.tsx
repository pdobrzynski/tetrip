import type { ReactNode } from 'react'

export type CalloutType = 'note' | 'warning' | 'experimental'

const LABELS: Record<CalloutType, string> = {
  note: 'Note',
  warning: 'Warning',
  experimental: 'Experimental',
}

const ICONS: Record<CalloutType, ReactNode> = {
  note: (
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4M12 8h.01" />
    </>
  ),
  warning: (
    <>
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <path d="M12 9v4M12 17h.01" />
    </>
  ),
  experimental: (
    <>
      <path d="M9 3h6M10 3v6L4.5 18.5A1.7 1.7 0 0 0 6 21h12a1.7 1.7 0 0 0 1.5-2.5L14 9V3" />
      <path d="M7 15h10" />
    </>
  ),
}

/** Yellow box for notes, warnings and experimental features. Markdown: `> [!NOTE]`, `> [!WARNING]`, `> [!EXPERIMENTAL]`. */
export default function Callout({ type = 'note', title, children }: { type?: CalloutType; title?: string; children: ReactNode }) {
  return (
    <div
      className="my-5 rounded-lg px-4 py-3"
      role={type === 'warning' ? 'alert' : 'note'}
      style={{ background: 'var(--callout-bg)', borderLeft: '3px solid var(--callout)' }}
    >
      <div className="flex items-center gap-2 mb-1.5 text-sm font-semibold" style={{ color: 'var(--callout-text)' }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          {ICONS[type]}
        </svg>
        {title ?? LABELS[type]}
      </div>
      {/* Markdown paragraphs inside bring their own bottom margin */}
      <div className="text-sm leading-relaxed [&>p:last-child]:mb-0" style={{ color: 'var(--text)' }}>
        {children}
      </div>
    </div>
  )
}
