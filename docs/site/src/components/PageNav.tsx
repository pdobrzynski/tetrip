import { useState, type ReactNode } from 'react'
import { PageNavContext, type PageNav } from '../hooks/usePageNav'

export default function PageNavProvider({ children }: { children: ReactNode }) {
  const [nav, setNav] = useState<PageNav | null>(null)
  return <PageNavContext.Provider value={{ nav, setNav }}>{children}</PageNavContext.Provider>
}
