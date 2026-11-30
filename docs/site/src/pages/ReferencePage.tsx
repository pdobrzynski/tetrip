import { useMarkdown } from '../hooks/useMarkdown'
import { useHeadings } from '../hooks/useHeadings'
import { useActiveHeading } from '../hooks/useActiveHeading'
import Sidebar from '../components/Sidebar'
import { usePublishPageNav } from '../hooks/usePageNav'
import ApiRenderer from '../components/ApiRenderer'

// Reference layout shared by the API and CLI pages: sidebar + ApiRenderer
export default function ReferencePage({ src }: { src: string }) {
  const { content, loading } = useMarkdown(src)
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
            <ApiRenderer content={content} />
          )}
        </div>
      </main>

      {/* Spacer matching the sidebar so the content sits in the middle of the screen */}
      <div className="hidden xl:block flex-shrink-0" style={{ width: '300px' }} aria-hidden />
    </div>
  )
}

function LoadingSkeleton() {
  return (
    <div className="space-y-4 animate-pulse">
      <div className="h-8 w-48 rounded" style={{ background: 'var(--bg-muted)' }} />
      <div className="h-4 w-full rounded" style={{ background: 'var(--bg-muted)' }} />
      <div className="h-4 w-5/6 rounded" style={{ background: 'var(--bg-muted)' }} />
      <div className="h-40 rounded" style={{ background: 'var(--bg-muted)' }} />
    </div>
  )
}
