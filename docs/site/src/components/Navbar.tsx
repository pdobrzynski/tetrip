import { NavLink } from 'react-router-dom'
import { DocSearch } from '@docsearch/react'
import { useTheme } from '../hooks/useTheme'

const links = [
  { to: '/docs', label: 'Docs' },
  { to: '/cli', label: 'CLI' },
  { to: '/api', label: 'API' },
]

// Algolia DocSearch credentials, from site/.env (see .env.example)
const ALGOLIA_APP_ID = import.meta.env.VITE_ALGOLIA_APP_ID as string | undefined
const ALGOLIA_API_KEY = import.meta.env.VITE_ALGOLIA_API_KEY as string | undefined
const ALGOLIA_INDEX_NAME = import.meta.env.VITE_ALGOLIA_INDEX_NAME as string | undefined

export default function Navbar() {
  const [theme, toggleTheme] = useTheme()

  return (
    <nav
      className="sticky top-0 z-50 flex items-center justify-between px-6 h-14"
      style={{
        background: 'var(--nav-bg)',
        backdropFilter: 'blur(12px)',
        borderBottom: '1px solid var(--border)',
      }}
    >
      {/* Logo + section links */}
      <div className="flex items-center gap-6">
        <NavLink to="/" className="flex items-center gap-2 no-underline">
          <img src="/logo.svg" alt="" className="h-8 w-auto" />
          <span
            className="font-bold text-xl tracking-tight"
            style={{ color: 'var(--text-strong)' }}
          >
            Tetrip
          </span>
        </NavLink>

        <div className="flex items-center gap-1">
          {links.map(({ to, label }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `px-4 py-2 rounded-lg text-base font-medium transition-colors no-underline ${
                  isActive
                    ? ''
                    : 'text-[var(--text)] hover:text-[var(--text-strong)]'
                }`
              }
              style={({ isActive }) =>
                isActive
                  ? { background: 'var(--bg-active)', color: 'var(--accent)' }
                  : {}
              }
            >
              {label}
            </NavLink>
          ))}
        </div>
      </div>

      {/* GitHub, theme switch, search */}
      <div className="flex items-center gap-1">
        <IconButton
          as="a"
          href="https://github.com/pdobrzynski/tetrip"
          label="GitHub repository"
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.38-5.26 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
          </svg>
        </IconButton>

        <IconButton
          as="button"
          onClick={toggleTheme}
          label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {theme === 'dark' ? (
            // Sun: shown in dark mode, switches to light
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
            </svg>
          ) : (
            // Moon: shown in light mode, switches to dark
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          )}
        </IconButton>

        <div className="ml-2">
          {ALGOLIA_APP_ID && ALGOLIA_API_KEY && ALGOLIA_INDEX_NAME ? (
            <DocSearch appId={ALGOLIA_APP_ID} apiKey={ALGOLIA_API_KEY} indexName={ALGOLIA_INDEX_NAME} />
          ) : (
            // Same look as the DocSearch button until Algolia credentials are configured
            <button
              type="button"
              className="DocSearch DocSearch-Button"
              title="Search is not configured yet"
              disabled
              style={{ cursor: 'not-allowed' }}
            >
              <span className="DocSearch-Button-Container">
                <svg width="17" height="17" className="DocSearch-Search-Icon" viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M14.386 14.386l4.0877 4.0877-4.0877-4.0877c-2.9418 2.9419-7.7115 2.9419-10.6533 0-2.9419-2.9418-2.9419-7.7115 0-10.6533 2.9418-2.9419 7.7115-2.9419 10.6533 0 2.9419 2.9418 2.9419 7.7115 0 10.6533z" stroke="currentColor" fill="none" fillRule="evenodd" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="DocSearch-Button-Placeholder">Search</span>
              </span>
            </button>
          )}
        </div>
      </div>
    </nav>
  )
}

type IconButtonProps = { label: string; children: React.ReactNode } & (
  | { as: 'a'; href: string }
  | { as: 'button'; onClick: () => void }
)

function IconButton(props: IconButtonProps) {
  const className =
    'flex items-center justify-center w-10 h-10 rounded-lg transition-colors text-[var(--text-muted)] hover:text-[var(--text-strong)] hover:bg-[var(--bg-muted)]'
  if (props.as === 'a') {
    return (
      <a href={props.href} target="_blank" rel="noreferrer" aria-label={props.label} title={props.label} className={className}>
        {props.children}
      </a>
    )
  }
  return (
    <button type="button" onClick={props.onClick} aria-label={props.label} title={props.label} className={className}>
      {props.children}
    </button>
  )
}
