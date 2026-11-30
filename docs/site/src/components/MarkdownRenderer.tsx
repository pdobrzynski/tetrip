import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSlug from 'rehype-slug'
import CodeBlock from './CodeBlock'
import ScreenshotPlaceholder from './ScreenshotPlaceholder'
import Screenshot from './Screenshot'
import Callout, { type CalloutType } from './Callout'
import type { Components } from 'react-markdown'
import type { Element, ElementContent, Root } from 'hast'

const SCREENSHOT_RE = /^\[\s*Screenshot:\s*(.+?)\s*\]$/

// `> [!NOTE]` (GitHub style) or `> **Note**` on the first line of a blockquote
const CALLOUT_MARKER_RE = /^\[!(NOTE|WARNING|EXPERIMENTAL)\][ \t]*\n?/i
const CALLOUT_STRONG_RE = /^(note|warning|experimental):?$/i

const isElement = (n: ElementContent | undefined, tag: string): n is Element =>
  n?.type === 'element' && n.tagName === tag

/** Marks callout blockquotes with data-callout and strips the marker text. */
function rehypeCallouts() {
  const walk = (node: Root | Element) => {
    for (const child of node.children) {
      if (child.type !== 'element') continue
      if (child.tagName === 'blockquote') markCallout(child)
      walk(child)
    }
  }
  const markCallout = (quote: Element) => {
    const p = quote.children.find((c): c is Element => c.type === 'element')
    if (!isElement(p, 'p')) return
    const [first, second] = p.children
    let type: string | undefined

    if (first?.type === 'text' && CALLOUT_MARKER_RE.test(first.value)) {
      type = first.value.match(CALLOUT_MARKER_RE)![1]
      first.value = first.value.replace(CALLOUT_MARKER_RE, '')
    } else if (isElement(first, 'strong') && first.children[0]?.type === 'text') {
      const m = first.children[0].value.trim().match(CALLOUT_STRONG_RE)
      if (!m) return
      type = m[1]
      p.children.shift()
      if (second?.type === 'text') second.value = second.value.replace(/^\s+/, '')
    }
    if (!type) return

    quote.properties = { ...quote.properties, dataCallout: type.toLowerCase() }
    // Drop the paragraph if the marker was all it held
    if (p.children.every(c => c.type === 'text' && !c.value.trim())) {
      quote.children = quote.children.filter(c => c !== p)
    }
  }
  return (tree: Root) => walk(tree)
}

const components: Components = {
  h1: ({ id, children }) => (
    <h1 id={id} className="text-[2.5rem] leading-tight font-bold mb-8 mt-2" style={{ color: 'var(--text-strong)', letterSpacing: '-0.5px' }}>
      {children}
    </h1>
  ),
  h2: ({ id, children }) => (
    <h2 id={id} className="text-[2rem] leading-tight font-bold mb-6 mt-12 pt-8" style={{ color: 'var(--text-strong)', borderTop: '1px solid var(--border)' }}>
      {children}
    </h2>
  ),
  h3: ({ id, children }) => (
    <h3 id={id} className="text-2xl leading-snug font-bold mb-5 mt-10" style={{ color: 'var(--accent-strong)' }}>
      {children}
    </h3>
  ),
  h4: ({ id, children }) => (
    <h4 id={id} className="text-lg font-semibold mb-3 mt-8" style={{ color: 'var(--text)' }}>
      {children}
    </h4>
  ),
  p: ({ children }) => {
    const text = String(children)
    const match = text.match(SCREENSHOT_RE)
    if (match) return <ScreenshotPlaceholder caption={match[1]} />
    return (
      <p className="mb-5 leading-[1.65]" style={{ color: 'var(--text)' }}>
        {children}
      </p>
    )
  },
  code: ({ className, children, ...props }) => {
    // Fenced blocks without a language have no className, but their text always ends with a newline
    const isInline = !className && !String(children).includes('\n')
    if (isInline) {
      return (
        <code
          className="px-1.5 py-0.5 rounded text-sm font-mono"
          style={{ background: 'var(--code-inline-bg)', color: 'var(--code-inline-fg)', border: '1px solid var(--border)' }}
          {...(props as React.HTMLAttributes<HTMLElement>)}
        >
          {children}
        </code>
      )
    }
    const lang = (className ?? '').replace('language-', '') || 'plaintext'
    return <CodeBlock code={String(children).replace(/\n$/, '')} language={lang} />
  },
  pre: ({ children }) => <>{children}</>,
  ul: ({ children }) => (
    <ul className="mb-5 pl-6 space-y-1.5" style={{ color: 'var(--text)', listStyleType: 'disc' }}>
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-5 pl-6 space-y-1.5" style={{ color: 'var(--text)', listStyleType: 'decimal' }}>
      {children}
    </ol>
  ),
  li: ({ children }) => (
    <li className="leading-[1.65]" style={{ color: 'var(--text)' }}>{children}</li>
  ),
  a: ({ href, children }) => (
    <a href={href} style={{ color: 'var(--accent)', textDecoration: 'none' }}
      onMouseEnter={e => ((e.target as HTMLElement).style.color = 'var(--accent-strong)')}
      onMouseLeave={e => ((e.target as HTMLElement).style.color = 'var(--accent)')}
    >
      {children}
    </a>
  ),
  img: ({ src, alt }) => <Screenshot src={String(src ?? '')} alt={alt ?? ''} />,
  strong: ({ children }) => (
    <strong style={{ color: 'var(--text-strong)', fontWeight: 600 }}>{children}</strong>
  ),
  blockquote: ({ node, children }) => {
    const type = node?.properties?.dataCallout
    if (type) return <Callout type={type as CalloutType}>{children}</Callout>
    return (
    <blockquote className="pl-4 my-4 italic" style={{ borderLeft: '3px solid var(--accent)', color: 'var(--text)' }}>
      {children}
    </blockquote>
    )
  },
  hr: () => <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '2rem 0' }} />,
  table: ({ children }) => (
    <div className="overflow-x-auto my-6">
      <table className="w-full text-sm" style={{ borderCollapse: 'collapse', border: '1px solid var(--border)' }}>
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => <thead style={{ background: 'var(--bg-muted)' }}>{children}</thead>,
  th: ({ children }) => (
    <th className="px-4 py-2.5 text-left font-semibold text-xs uppercase tracking-wider" style={{ color: 'var(--text-sub)', borderBottom: '1px solid var(--border)' }}>
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="px-4 py-2.5 font-mono text-xs" style={{ color: 'var(--text)', borderBottom: '1px solid var(--border-soft)' }}>
      {children}
    </td>
  ),
}

export default function MarkdownRenderer({ content }: { content: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSlug, rehypeCallouts]} components={components}>
      {content}
    </ReactMarkdown>
  )
}
