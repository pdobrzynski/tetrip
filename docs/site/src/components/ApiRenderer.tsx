import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeSlug from 'rehype-slug'
import CodeBlock from './CodeBlock'
import type { Components } from 'react-markdown'

function MethodSignature({ name }: { name: string }) {
  const parts = name.split(/(\(.*?\)|\s*→.*$)/)
  return (
    <span>
      {parts.map((p, i) =>
        p.startsWith('(') || p.startsWith(' →') ? (
          <span key={i} style={{ color: 'var(--text)', fontWeight: 400 }}>{p}</span>
        ) : (
          <span key={i} style={{ color: 'var(--accent)' }}>{p}</span>
        )
      )}
    </span>
  )
}

const components: Components = {
  h1: ({ id, children }) => (
    <h1 id={id} className="text-[2.5rem] leading-tight font-bold mb-4" style={{ color: 'var(--text-strong)', letterSpacing: '-0.5px' }}>
      {children}
    </h1>
  ),
  h2: ({ id, children }) => (
    <h2 id={id} className="text-2xl font-bold mb-6 mt-14 px-4 py-2 rounded-lg"
      style={{ color: 'var(--accent)', background: 'var(--bg-muted)', border: '1px solid var(--border)', display: 'inline-block' }}>
      {children}
    </h2>
  ),
  h3: ({ id, children }) => {
    const text = String(children)
    const isMethod = text.includes('(') || text.includes('.')
    return (
      <h3 id={id} className="font-mono text-xl font-semibold mt-12 mb-4 pt-8"
        style={{ borderTop: '1px solid var(--border-soft)', color: 'var(--text-strong)' }}>
        {isMethod ? <MethodSignature name={text} /> : <span style={{ color: 'var(--accent-strong)' }}>{text}</span>}
      </h3>
    )
  },
  h4: ({ id, children }) => (
    <h4 id={id} className="text-sm font-semibold uppercase tracking-widest mt-7 mb-3" style={{ color: 'var(--text-faint)' }}>
      {children}
    </h4>
  ),
  p: ({ children }) => (
    <p className="mb-5 leading-[1.65] text-base" style={{ color: 'var(--text)' }}>{children}</p>
  ),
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
    <ul className="mb-5 pl-6 space-y-1.5 text-base" style={{ color: 'var(--text)', listStyleType: 'disc' }}>{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-5 pl-6 space-y-1.5 text-base" style={{ color: 'var(--text)', listStyleType: 'decimal' }}>{children}</ol>
  ),
  li: ({ children }) => <li className="leading-[1.65]">{children}</li>,
  a: ({ href, children }) => (
    <a href={href} style={{ color: 'var(--accent)', textDecoration: 'none' }}
      onMouseEnter={e => ((e.target as HTMLElement).style.color = 'var(--accent-strong)')}
      onMouseLeave={e => ((e.target as HTMLElement).style.color = 'var(--accent)')}
    >
      {children}
    </a>
  ),
  strong: ({ children }) => <strong style={{ color: 'var(--text-strong)', fontWeight: 600 }}>{children}</strong>,
  hr: () => <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: '2.5rem 0' }} />,
  blockquote: ({ children }) => (
    <blockquote className="pl-4 my-5 text-base" style={{ borderLeft: '3px solid var(--accent)', color: 'var(--text)' }}>
      {children}
    </blockquote>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto my-6 rounded-lg" style={{ border: '1px solid var(--border)' }}>
      <table className="api-table w-full text-sm" style={{ borderCollapse: 'collapse' }}>{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead style={{ background: 'var(--bg-muted)' }}>{children}</thead>,
  th: ({ children }) => (
    <th className="px-4 py-2.5 text-left font-semibold text-xs uppercase tracking-wider"
      style={{ color: 'var(--text-sub)', borderBottom: '1px solid var(--border)' }}>
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="px-4 py-3 font-mono text-sm" style={{ color: 'var(--text)', borderBottom: '1px solid var(--border-soft)' }}>
      {children}
    </td>
  ),
}

export default function ApiRenderer({ content }: { content: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeSlug]} components={components}>
      {content}
    </ReactMarkdown>
  )
}
