interface Props {
  caption: string
}

export default function ScreenshotPlaceholder({ caption }: Props) {
  return (
    <div
      className="my-6 rounded-xl overflow-hidden"
      style={{ border: '1px solid var(--border)' }}
    >
      <div
        className="flex flex-col items-center justify-center gap-3 py-12"
        style={{ background: 'var(--bg-subtle)' }}
      >
        <svg width="36" height="36" viewBox="0 0 24 24" fill="none" strokeWidth="1.5" style={{ stroke: 'var(--border-strong)' }}>
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <circle cx="8.5" cy="8.5" r="1.5" />
          <polyline points="21 15 16 10 5 21" />
        </svg>
        <span className="text-sm" style={{ color: 'var(--text-faint)' }}>Screenshot</span>
      </div>
      <div
        className="px-4 py-2.5 text-sm text-center"
        style={{ background: 'var(--bg)', color: 'var(--text)', borderTop: '1px solid var(--border)' }}
      >
        {caption}
      </div>
    </div>
  )
}
