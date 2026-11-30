import { useMarkdown } from '../hooks/useMarkdown'
import { useHeadings } from '../hooks/useHeadings'
import { useActiveHeading } from '../hooks/useActiveHeading'
import Sidebar from '../components/Sidebar'
import { usePublishPageNav } from '../hooks/usePageNav'
import MarkdownRenderer from '../components/MarkdownRenderer'

export default function DocsPage() {
  const { content, loading } = useMarkdown('/DOCS.md')
  const headings = useHeadings(content)
  const [activeId, setActiveId] = useActiveHeading(headings)
  usePublishPageNav(headings, activeId, setActiveId)

  return (
    <div className="flex min-h-screen w-full">
      {/* Sidebar */}
      <aside
        className="hidden lg:block flex-shrink-0 sticky top-14 self-start overflow-y-auto"
        style={{
          width: '300px',
          maxHeight: 'calc(100vh - 56px)',
          borderRight: '1px solid var(--border)',
        }}
      >
        <Sidebar headings={headings} activeId={activeId} onNavigate={setActiveId} />
      </aside>

      {/* Main content: fills the space between the side panels, centred */}
      <main className="flex-1 min-w-0 px-4 sm:px-8 lg:pl-14 lg:pr-10 py-6 lg:py-8">
        <div className="doc-content mx-auto" style={{ maxWidth: '1000px' }}>
          {loading ? (
            <LoadingSkeleton />
          ) : (
            <MarkdownRenderer content={content} />
          )}
        </div>
      </main>

      {/* Right TOC */}
      <aside
        className="hidden xl:block flex-shrink-0 sticky top-14 self-start overflow-y-auto"
        style={{ width: '300px', maxHeight: 'calc(100vh - 56px)', padding: '1rem 1rem 1rem 0' }}
      >
        <TocPanel headings={headings} activeId={activeId} onNavigate={setActiveId} />
      </aside>
    </div>
  )
}

// Lists the subsections (h4) of the section open in the left sidebar (h3)
function TocPanel({ headings, activeId, onNavigate }: { headings: { id: string; text: string; level: number }[]; activeId: string; onNavigate: (id: string) => void }) {
  // Find the h3 being read: the last h3 at or before the active heading.
  // On an h2 (or before any h3), use the h2's first h3, as the left sidebar does
  let section = -1
  const activeIndex = headings.findIndex(h => h.id === activeId)
  for (let i = 0; i <= activeIndex; i++) {
    if (headings[i].level === 3) section = i
    if (headings[i].level <= 2) section = -1
  }
  if (section === -1) {
    const onH2 = headings[activeIndex]?.level === 2
    for (let i = activeIndex + 1; i < headings.length; i++) {
      const level = headings[i].level
      if (level === 3) { section = i; break }
      // An h2 with no h3s of its own is a sidebar item by itself: nothing to list
      if (level === 4 || (level === 2 && onH2)) break
    }
  }
  if (section === -1) return null

  const items: typeof headings = []
  for (let i = section + 1; i < headings.length && headings[i].level > 3; i++) {
    if (headings[i].level === 4) items.push(headings[i])
  }
  if (items.length === 0) return null

  return (
    <ul className="py-1" style={{ borderLeft: '1px solid var(--border)' }}>
      {items.map(h => {
        const active = activeId === h.id
        return (
          <li key={h.id}>
            <button
              onClick={() => {
                onNavigate(h.id)
                document.getElementById(h.id)?.scrollIntoView({ behavior: 'smooth' })
              }}
              className="block text-sm leading-5 py-1 pl-4 pr-2 text-left w-full transition-colors truncate"
              style={{ color: active ? 'var(--accent)' : 'var(--text-muted)', background: 'none' }}
              onMouseEnter={e => ((e.currentTarget as HTMLElement).style.color = active ? 'var(--accent)' : 'var(--text-strong)')}
              onMouseLeave={e => ((e.currentTarget as HTMLElement).style.color = active ? 'var(--accent)' : 'var(--text-muted)')}
            >
              {h.text}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function LoadingSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-8 w-48 rounded" style={{ background: 'var(--bg-muted)' }} />
      <div className="h-4 w-full rounded" style={{ background: 'var(--bg-muted)' }} />
      <div className="h-4 w-5/6 rounded" style={{ background: 'var(--bg-muted)' }} />
      <div className="h-4 w-4/6 rounded" style={{ background: 'var(--bg-muted)' }} />
      <div className="h-32 rounded" style={{ background: 'var(--bg-muted)' }} />
    </div>
  )
}
