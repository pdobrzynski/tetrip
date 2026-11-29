type Props = {
  image: string
  isFailShot?: boolean
  onLoad?: (naturalWidth: number, naturalHeight: number) => void
  /** Fit within this height (px); otherwise the screenshot keeps to a share of the window. */
  maxHeight?: number
  children?: React.ReactNode
}

export default function ScreenshotView({ image, isFailShot, onLoad, maxHeight, children }: Props) {
  return (
    <div style={{ position: 'relative', width: 'fit-content', margin: '0 auto' }}>
      <img
        key={image}
        src={image}
        alt="screenshot"
        onLoad={(e) => {
          const img = e.currentTarget
          onLoad?.(img.naturalWidth, img.naturalHeight)
        }}
        style={{
          display: 'block',
          maxWidth: '100%',
          maxHeight: maxHeight ?? 'min(72vh, 760px)',
          borderRadius: 14,
          border: `1px solid ${isFailShot ? 'rgba(var(--color-fail-rgb),.5)' : 'var(--color-border)'}`,
          boxShadow: isFailShot ? '0 0 0 3px rgba(var(--color-fail-rgb),.15), var(--shadow-md)' : 'var(--shadow-md)',
        }}
      />
      {children && (
        <div style={{ position: 'absolute', inset: 0, borderRadius: 14, overflow: 'hidden' }}>{children}</div>
      )}
    </div>
  )
}
