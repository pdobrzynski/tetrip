type Props = {
  image:       string
  isFailShot?: boolean
  onLoad?:     (naturalWidth: number, naturalHeight: number) => void
  children?:   React.ReactNode
}

export default function ScreenshotView({ image, isFailShot, onLoad, children }: Props) {
  return (
    <div style={{ position: 'relative', width: 'fit-content', margin: '0 auto' }}>
      <img
        key={image}
        src={image}
        alt="screenshot"
        onLoad={e => {
          const img = e.currentTarget
          onLoad?.(img.naturalWidth, img.naturalHeight)
        }}
        style={{
          display: 'block',
          maxWidth: '100%',
          maxHeight: 'min(72vh, 760px)',
          borderRadius: 6,
          border: `1px solid ${isFailShot ? 'rgba(244,135,113,.4)' : 'var(--color-border)'}`,
          boxShadow: isFailShot ? '0 0 16px rgba(244,135,113,.2)' : '0 4px 24px rgba(0,0,0,.4)',
        }}
      />
      {children && (
        <div style={{ position: 'absolute', inset: 0, borderRadius: 6, overflow: 'hidden' }}>
          {children}
        </div>
      )}
    </div>
  )
}
