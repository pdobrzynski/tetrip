import { useState } from 'react'

type Props = {
  /** Where the height is remembered between visits. */
  storageKey: string
  /** The height to start from, and to return to on a double-click. */
  defaultHeight: () => number
  /** Room kept free above the panel, so the view it shares the window with stays usable. */
  reserve: number
  children: React.ReactNode
}

const MIN_HEIGHT = 100

/** A panel along the bottom of the window, resized by dragging its top edge. */
export default function ResizablePanel({ storageKey, defaultHeight, reserve, children }: Props) {
  const clamp = (h: number) => Math.round(Math.max(MIN_HEIGHT, Math.min(window.innerHeight - reserve, h)))
  const [height, setHeight] = useState(() => clamp(Number(localStorage.getItem(storageKey)) || defaultHeight()))

  const save = (h: number) => {
    setHeight(h)
    localStorage.setItem(storageKey, String(h))
  }

  const startResize = (down: React.PointerEvent<HTMLDivElement>) => {
    down.preventDefault()
    const handle = down.currentTarget
    handle.setPointerCapture(down.pointerId)
    const startY = down.clientY
    const startHeight = height
    let next = startHeight
    const move = (e: PointerEvent) => {
      next = clamp(startHeight + startY - e.clientY)
      setHeight(next)
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      save(next)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }

  return (
    <div
      style={{
        height,
        flexShrink: 0,
        position: 'relative',
        borderTop: '1px solid var(--color-border)',
        background: 'var(--color-surface)',
      }}
    >
      <div
        onPointerDown={startResize}
        onDoubleClick={() => save(clamp(defaultHeight()))}
        title="Drag to resize · double-click to reset"
        style={{ position: 'absolute', top: -4, left: 0, right: 0, height: 8, cursor: 'row-resize', zIndex: 3 }}
      />
      {children}
    </div>
  )
}
