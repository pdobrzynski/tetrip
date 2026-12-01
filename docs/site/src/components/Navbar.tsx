import { useCallback, useEffect, useState } from 'react'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { DocSearch, type HitComponentProps } from '@docsearch/react'
import { useTheme } from '../hooks/useTheme'
import { usePageNav } from '../hooks/usePageNav'
import Sidebar from './Sidebar'

const links = [
  { to: '/docs', label: 'Docs' },
  { to: '/cli', label: 'CLI' },
  { to: '/api', label: 'API' },
]

const GITHUB_URL = 'https://github.com/pdobrzynski/tetrip'

/** The path and #hash of an indexed https://tetrip.dev URL, so results stay on the site being viewed. */
function sitePath(url: string): string {
  const { pathname, hash } = new URL(url, window.location.origin)
  return pathname + hash
}

function SearchHit({ hit, children }: HitComponentProps) {
  return <Link to={hit.url}>{children}</Link>
}

// Algolia DocSearch credentials, from site/.env (see .env.example)
const ALGOLIA_APP_ID = import.meta.env.VITE_ALGOLIA_APP_ID as string | undefined
const ALGOLIA_API_KEY = import.meta.env.VITE_ALGOLIA_API_KEY as string | undefined
const ALGOLIA_INDEX_NAME = import.meta.env.VITE_ALGOLIA_INDEX_NAME as string | undefined

export default function Navbar() {
  const [theme, toggleTheme] = useTheme()
  const [menuOpen, setMenuOpen] = useState(false)
  // Which panel the menu shows: the page's sections first, or the site menu
  const [menuMain, setMenuMain] = useState(false)
  const closeMenu = useCallback(() => setMenuOpen(false), [])
  const openMenu = () => {
    setMenuMain(false)
    setMenuOpen(true)
  }

  return (
    <>
      <nav
        className="sticky top-0 z-50 flex items-center justify-between px-3 lg:px-6 h-14"
        style={{
          background: 'var(--nav-bg)',
          backdropFilter: 'blur(12px)',
          borderBottom: '1px solid var(--border)',
        }}
      >
        {/* Menu button (narrow screens), logo, section links (wide screens) */}
        <div className="flex items-center gap-2 lg:gap-6 min-w-0">
          <IconButton as="button" onClick={openMenu} label="Open menu" className="flex lg:hidden">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          </IconButton>

          <Logo />

          <div className="hidden lg:flex items-center gap-1">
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

        {/* GitHub (wide screens), theme switch, search */}
        <div className="flex items-center gap-1 flex-shrink-0">
          <IconButton as="a" href={GITHUB_URL} label="GitHub repository" className="hidden lg:flex">
            <GitHubIcon />
          </IconButton>

          <ThemeButton theme={theme} onClick={toggleTheme} />

          <div className="ml-1 lg:ml-2">
            <Search />
          </div>
        </div>
      </nav>

      <MobileMenu
        open={menuOpen}
        onClose={closeMenu}
        showMain={menuMain}
        onShowMain={() => setMenuMain(true)}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    </>
  )
}

/** The drawer of narrow screens: the page's sections, or the site menu. */
function MobileMenu({
  open,
  onClose,
  showMain,
  onShowMain,
  theme,
  onToggleTheme,
}: {
  open: boolean
  onClose: () => void
  showMain: boolean
  onShowMain: () => void
  theme: string
  onToggleTheme: () => void
}) {
  const pageNav = usePageNav()
  const { pathname } = useLocation()
  // Close on navigation
  useEffect(() => {
    onClose()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])

  // Close with Escape; keep the page underneath from scrolling
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = overflow
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  const showPage = pageNav !== null && pageNav.headings.length > 0 && !showMain

  return (
    <div className={`lg:hidden fixed inset-0 z-[60] ${open ? '' : 'pointer-events-none'}`} aria-hidden={!open}>
      {/* Backdrop */}
      <div
        className="absolute inset-0 transition-opacity duration-200"
        style={{ background: 'rgba(0, 0, 0, 0.6)', opacity: open ? 1 : 0 }}
        onClick={onClose}
      />

      {/* Panel */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        className="absolute inset-y-0 left-0 flex flex-col duration-200"
        style={{
          width: 'min(83vw, 320px)',
          background: 'var(--bg)',
          borderRight: '1px solid var(--border)',
          transform: open ? 'translateX(0)' : 'translateX(-100%)',
          visibility: open ? 'visible' : 'hidden',
          transitionProperty: 'transform, visibility',
        }}
      >
        <div
          className="flex items-center justify-between px-3 h-14 flex-shrink-0"
          style={{ borderBottom: '1px solid var(--border)' }}
        >
          <Logo onClick={onClose} />
          <div className="flex items-center gap-1">
            <ThemeButton theme={theme} onClick={onToggleTheme} />
            <IconButton as="button" onClick={onClose} label="Close menu">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </IconButton>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain">
          {showPage ? (
            <>
              <button
                type="button"
                onClick={onShowMain}
                className="w-full text-left px-6 py-3 font-medium"
                style={{ color: 'var(--text-strong)', background: 'var(--bg-subtle)', borderBottom: '1px solid var(--border)' }}
              >
                ← Back to main menu
              </button>
              <Sidebar
                headings={pageNav.headings}
                activeId={pageNav.activeId}
                onNavigate={pageNav.onNavigate}
                onItemClick={onClose}
                showSubitems
              />
            </>
          ) : (
            <ul className="py-3 px-3">
              {links.map(({ to, label }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    onClick={onClose}
                    className="block px-3 py-2.5 rounded-lg text-base font-medium no-underline"
                    style={({ isActive }) =>
                      isActive
                        ? { background: 'var(--bg-active)', color: 'var(--accent)' }
                        : { color: 'var(--text)' }
                    }
                  >
                    {label}
                  </NavLink>
                </li>
              ))}
              <li>
                <a
                  href={GITHUB_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-base font-medium no-underline"
                  style={{ color: 'var(--text)' }}
                >
                  GitHub
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M7 17L17 7M8 7h9v9" />
                  </svg>
                </a>
              </li>
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

function Logo({ onClick }: { onClick?: () => void }) {
  return (
    <NavLink to="/" className="flex items-center gap-2 no-underline flex-shrink-0" onClick={onClick}>
      <img src="/logo.svg" alt="" className="h-8 w-auto" />
      <span
        className="font-bold text-xl tracking-tight"
        style={{ color: 'var(--text-strong)' }}
      >
        Tetrip
      </span>
    </NavLink>
  )
}

function ThemeButton({ theme, onClick }: { theme: string; onClick: () => void }) {
  return (
    <IconButton
      as="button"
      onClick={onClick}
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
  )
}

function Search() {
  const navigate = useNavigate()
  if (ALGOLIA_APP_ID && ALGOLIA_API_KEY && ALGOLIA_INDEX_NAME) {
    // Results open through the router, and ScrollToLocation (App.tsx) scrolls to the heading once the
    // page has rendered it. A plain link reloads the site, or on the same page the browser's jump is
    // undone when the modal closes and scrolls back to where it was opened.
    return (
      <DocSearch
        appId={ALGOLIA_APP_ID}
        apiKey={ALGOLIA_API_KEY}
        indices={[ALGOLIA_INDEX_NAME]}
        transformItems={items => items.map(item => ({ ...item, url: sitePath(item.url) }))}
        hitComponent={SearchHit}
        navigator={{ navigate: ({ itemUrl }) => navigate(itemUrl) }}
      />
    )
  }
  // Same look as the DocSearch button until Algolia credentials are configured
  return (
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
  )
}

function GitHubIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12a11.5 11.5 0 0 0 7.86 10.92c.58.1.79-.25.79-.56v-2c-3.2.7-3.87-1.37-3.87-1.37-.52-1.33-1.28-1.68-1.28-1.68-1.04-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.83 1.19 3.09 0 4.41-2.69 5.38-5.26 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  )
}

type IconButtonProps = { label: string; children: React.ReactNode; className?: string } & (
  | { as: 'a'; href: string }
  | { as: 'button'; onClick: () => void }
)

function IconButton(props: IconButtonProps) {
  const className =
    `${props.className ?? 'flex'} items-center justify-center w-10 h-10 flex-shrink-0 rounded-lg transition-colors text-[var(--text-muted)] hover:text-[var(--text-strong)] hover:bg-[var(--bg-muted)]`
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
