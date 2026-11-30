import type { HeadingItem } from '../hooks/useHeadings'

interface Props {
  headings: HeadingItem[]
  activeId: string
  onNavigate: (id: string) => void
  /** Runs when an item is chosen, before the page scrolls to it (the mobile menu closes itself). */
  onItemClick?: () => void
  /** Also list the subsections (h4) of the item being read - the mobile menu has no right-hand panel. */
  showSubitems?: boolean
}

export default function Sidebar({ headings, activeId, onNavigate, onItemClick, showSubitems = false }: Props) {
  const handleClick = (id: string) => {
    onNavigate(id)
    onItemClick?.()
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
  }

  // Group h3s under their nearest h2, and h4s under their h3
  const groups: { label: HeadingItem; items: { item: HeadingItem; subitems: HeadingItem[] }[] }[] = []
  for (const h of headings) {
    const group = groups[groups.length - 1]
    if (h.level === 2) {
      groups.push({ label: h, items: [] })
    } else if (h.level === 3 && group) {
      group.items.push({ item: h, subitems: [] })
    } else if (h.level === 4 && group && group.items.length > 0) {
      group.items[group.items.length - 1].subitems.push(h)
    }
  }

  // Map every heading to the sidebar item that should stay highlighted while
  // reading it: h4s map to their h3, an h2 with children maps to its first child
  const itemFor = new Map<string, string>()
  let current = groups[0] ? (groups[0].items[0]?.item ?? groups[0].label).id : ''
  for (const h of headings) {
    if (h.level === 2) {
      const group = groups.find(g => g.label.id === h.id)
      if (group) current = (group.items[0]?.item ?? group.label).id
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

          {items.map(({ item, subitems }) => (
            <div key={item.id}>
              <NavItem
                text={item.text}
                id={item.id}
                active={activeItem === item.id}
                onClick={handleClick}
              />
              {showSubitems && activeItem === item.id && subitems.length > 0 && (
                <div className="ml-3 mb-1">
                  {subitems.map(sub => (
                    <NavItem
                      key={sub.id}
                      text={sub.text}
                      id={sub.id}
                      active={activeId === sub.id}
                      onClick={handleClick}
                      small
                    />
                  ))}
                </div>
              )}
            </div>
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
  small = false,
}: {
  text: string
  id: string
  active: boolean
  onClick: (id: string) => void
  small?: boolean
}) {
  return (
    <button
      onClick={() => onClick(id)}
      className="w-full text-left block px-3 py-1.5 leading-6 font-medium transition-all border-l-2 truncate"
      style={{
        color: active ? 'var(--accent)' : 'var(--text-muted)',
        borderLeftColor: active ? 'var(--accent)' : 'transparent',
        background: 'transparent',
        fontSize: small ? '0.9rem' : '1rem',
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
