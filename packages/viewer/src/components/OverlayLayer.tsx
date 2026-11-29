import { useEffect, useRef, useState } from 'react'
import type { UINode } from '../core/adapter'

type NaturalSize = { w: number; h: number }

type Props = {
  nodes: UINode[]
  naturalSize: NaturalSize | null
  selectedNodeId: string | null
  hoveredNodeId?: string | null
  onSelect: (id: string) => void
  onHover?: (id: string | null) => void
}

export default function OverlayLayer({ nodes, naturalSize, selectedNodeId, hoveredNodeId, onSelect, onHover }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [renderSize, setRenderSize] = useState<NaturalSize | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return
      const { width, height } = entry.contentRect
      if (width > 0 && height > 0) setRenderSize({ w: width, h: height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const canRender = nodes.length > 0 && naturalSize && renderSize

  const scaleX = canRender ? renderSize!.w / naturalSize!.w : 1
  const scaleY = canRender ? renderSize!.h / naturalSize!.h : 1

  const sorted = canRender ? [...nodes].sort((a, b) => area(b) - area(a)) : []

  return (
    <div ref={containerRef} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      {sorted.map((node) => {
        const { left, top, right, bottom } = node.bounds
        const isSelected = node.id === selectedNodeId
        const isHovered = node.id === hoveredNodeId && !isSelected

        let border = '1px solid rgba(127,127,127,0.18)'
        let background = 'transparent'
        let boxShadow = 'none'

        if (isSelected) {
          border = '2px solid var(--color-accent)'
          background = 'rgba(var(--color-accent-rgb),0.15)'
          boxShadow = '0 0 0 1px rgba(var(--color-accent-rgb),0.3)'
        } else if (isHovered) {
          border = '1px solid var(--color-accent)'
          background = 'rgba(var(--color-accent-rgb),0.08)'
        }

        return (
          <div
            key={node.id}
            onClick={() => onSelect(node.id)}
            onMouseEnter={() => onHover?.(node.id)}
            onMouseLeave={() => onHover?.(null)}
            style={{
              position: 'absolute',
              left: left * scaleX,
              top: top * scaleY,
              width: (right - left) * scaleX,
              height: (bottom - top) * scaleY,
              boxSizing: 'border-box',
              border,
              background,
              boxShadow,
              cursor: 'pointer',
              pointerEvents: 'all',
              transition: 'background .08s, border-color .08s',
            }}
          >
            {(isHovered || isSelected) && (
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  fontSize: 10,
                  lineHeight: '16px',
                  padding: '0 5px',
                  background: 'var(--color-primary)',
                  color: 'var(--color-on-primary)',
                  borderRadius: '0 0 4px 0',
                  fontWeight: 500,
                  whiteSpace: 'nowrap',
                  pointerEvents: 'none',
                  maxWidth: '100%',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {nodeLabel(node)}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function area(n: UINode): number {
  return (n.bounds.right - n.bounds.left) * (n.bounds.bottom - n.bounds.top)
}

function nodeLabel(node: UINode): string {
  if (node.resourceId) {
    const suffix = node.resourceId.includes(':') ? (node.resourceId.split(':')[1] ?? node.resourceId) : node.resourceId
    return suffix.replace(/^id\//, '')
  }
  if (node.text) return node.text.length > 28 ? node.text.slice(0, 28) + '…' : node.text
  if (node.className) return node.className.split('.').pop() ?? node.className
  return node.id
}
