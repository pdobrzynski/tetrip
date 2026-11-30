import { createContext, useContext, useEffect } from 'react'
import type { HeadingItem } from './useHeadings'

/** The sidebar of the page on screen, so the mobile menu can show it. */
export interface PageNav {
  headings: HeadingItem[]
  activeId: string
  onNavigate: (id: string) => void
}

export const PageNavContext = createContext<{
  nav: PageNav | null
  setNav: (nav: PageNav | null) => void
}>({ nav: null, setNav: () => {} })

export function usePageNav(): PageNav | null {
  return useContext(PageNavContext).nav
}

/** Makes this page's sidebar available to the mobile menu while the page is shown. */
export function usePublishPageNav(headings: HeadingItem[], activeId: string, onNavigate: (id: string) => void) {
  const { setNav } = useContext(PageNavContext)
  useEffect(() => {
    setNav({ headings, activeId, onNavigate })
  }, [setNav, headings, activeId, onNavigate])
  useEffect(() => () => setNav(null), [setNav])
}
