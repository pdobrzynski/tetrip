import { useState, useMemo } from 'react'
import hljs from 'highlight.js/lib/core'
import typescript from 'highlight.js/lib/languages/typescript'
import bash from 'highlight.js/lib/languages/bash'
import plaintext from 'highlight.js/lib/languages/plaintext'

hljs.registerLanguage('typescript', typescript)
hljs.registerLanguage('ts', typescript)
hljs.registerLanguage('bash', bash)
hljs.registerLanguage('sh', bash)
hljs.registerLanguage('plaintext', plaintext)

const COLORFUL_LANGS = new Set(['ts', 'typescript', 'bash', 'sh'])

interface CodeBlockProps {
  code: string
  language?: string
}

export default function CodeBlock({ code, language = 'plaintext' }: CodeBlockProps) {
  const [copied, setCopied] = useState(false)
  const isColorful = COLORFUL_LANGS.has(language)

  // hljs.highlight() returns a plain string — no DOM mutation, no React conflict
  const highlighted = useMemo(() => {
    if (!isColorful) return null
    try {
      return hljs.highlight(code, { language }).value
    } catch {
      return null
    }
  }, [code, language, isColorful])

  const copy = () => {
    navigator.clipboard.writeText(code).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <div
      className="relative group rounded-xl overflow-hidden my-4"
      style={{ background: 'var(--code-bg)', border: '1px solid var(--code-block-border)', color: 'var(--code-fg)' }}
    >
      {language && language !== 'plaintext' && (
        <div className="absolute top-3 left-4 text-xs font-mono" style={{ color: 'var(--code-label)' }}>
          {language}
        </div>
      )}
      <button
        onClick={copy}
        className="code-copy absolute top-2.5 right-3 px-2 py-1 rounded text-xs font-mono opacity-0 group-hover:opacity-100 transition-opacity"
        style={{
          background: copied ? 'rgba(224,119,79,0.15)' : 'var(--code-copy-bg)',
          color: copied ? '#e0774f' : 'var(--code-copy-fg)',
          border: `1px solid ${copied ? 'rgba(224,119,79,0.4)' : 'var(--code-copy-border)'}`,
        }}
      >
        {copied ? 'copied!' : 'copy'}
      </button>
      <pre
        className="overflow-x-auto text-sm leading-relaxed"
        style={{ padding: '2.5rem 1.25rem 1.25rem', margin: 0 }}
      >
        {highlighted ? (
          <code
            className={`language-${language} tetrip-code`}
            style={{ fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, Consolas, monospace", color: 'var(--code-fg)' }}
            dangerouslySetInnerHTML={{ __html: highlighted }}
          />
        ) : (
          <code
            className="tetrip-plain"
            style={{ fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, Consolas, monospace", color: 'var(--code-fg)' }}
          >
            {code}
          </code>
        )}
      </pre>
    </div>
  )
}
