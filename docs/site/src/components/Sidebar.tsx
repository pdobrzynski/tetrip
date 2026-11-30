import type { HeadingItem } from '../hooks/useHeadings'

interface Props {
  headings: HeadingItem[]
  activeId: string
  onNavigate: (id: string) => void
}

export default function Sidebar({ headings, activeId, onNavigate }: Props) {
  const handleClick = (id: string) => {
    onNavigate(id)
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // Group h3s under their nearest h2
  const groups: { label: HeadingItem; items: HeadingItem[] }[] = []
  for (const h of headings) {
    if (h.level === 2) {
      groups.push({ label: h, items: [] })
    } else if (h.level === 3 && groups.length > 0) {
      groups[groups.length - 1].items.push(h)
    }
  }

  // Map every heading to the sidebar item that should stay highlighted while
  // reading it: h4s map to their h3, an h2 with children maps to its first child
  const itemFor = new Map<string, string>()
  let current = groups[0] ? (groups[0].items[0] ?? groups[0].label).id : ''
  for (const h of headings) {
    if (h.level === 2) {
      const group = groups.find(g => g.label.id === h.id)
      if (group) current = (group.items[0] ?? group.label).id
    } else if (h.level === 3) {
      current = h.id
    }
    itemFor.set(h.id, current)
  }
  const activeItem = itemFor.get(activeId) ?? activeId

  return (
    <nav className="py-5 px-3 space-y-6 text-sm">
      {groups.map(({ label, items }) => (
        <div key={label.id}>
          <p
            className="text-xs font-semibold uppercase tracking-widest mb-2 px-3"
            style={{ color: 'var(--text-faint)' }}
          >
            {label.text}
          </p>

          {/* If h2 has no h3 children, it's a clickable item itself */}
          {items.length === 0 && (
            <NavItem
              text={label.text}
              id={label.id}
              active={activeItem === label.id}
              onClick={handleClick}
            />
          )}

          {items.map(item => (
            <NavItem
              key={item.id}
              text={item.text}
              id={item.id}
              active={activeItem === item.id}
              onClick={handleClick}
            />
          ))}
        </div>
      ))}
    </nav>
  )
}

function NavItem({
  text,
  id,
  active,
  onClick,
}: {
  text: string
  id: string
  active: boolean
  onClick: (id: string) => void
}) {
  return (
    <button
      onClick={() => onClick(id)}
      className="w-full text-left block px-3 py-1.5 leading-6 font-medium transition-all border-l-2 truncate"
      style={{
        color: active ? 'var(--accent)' : 'var(--text-muted)',
        borderLeftColor: active ? 'var(--accent)' : 'transparent',
        background: 'transparent',
        fontSize: '1rem',
      }}
      onMouseEnter={e => {
        if (!active) {
          ;(e.currentTarget as HTMLElement).style.color = 'var(--text-strong)'
          ;(e.currentTarget as HTMLElement).style.borderLeftColor = 'var(--border-strong)'
        }
      }}
      onMouseLeave={e => {
        if (!active) {
          ;(e.currentTarget as HTMLElement).style.color = 'var(--text-muted)'
          ;(e.currentTarget as HTMLElement).style.borderLeftColor = 'transparent'
        }
      }}
    >
      {text}
    </button>
  )
}
