import { useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import Layout from './components/Layout'
import HomePage from './pages/HomePage'
import DocsPage from './pages/DocsPage'
import ReferencePage from './pages/ReferencePage'

/** On navigation, scrolls to the heading named by the URL's #hash, once the page has rendered it, or else to the top. */
function ScrollToLocation() {
  const { pathname, hash, key } = useLocation()
  useEffect(() => {
    const id = decodeURIComponent(hash.slice(1))
    if (!id) {
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
      return
    }
    const scroll = () => {
      const heading = document.getElementById(id)
      heading?.scrollIntoView()
      return heading !== null
    }
    if (scroll()) return
    // The page's markdown is still loading
    const observer = new MutationObserver(() => {
      if (scroll()) observer.disconnect()
    })
    observer.observe(document.getElementById('root')!, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [pathname, hash, key])
  return null
}

export default function App() {
  return (
    <BrowserRouter>
      <ScrollToLocation />
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/docs" element={<DocsPage />} />
          <Route path="/cli" element={<ReferencePage key="cli" src="/CLI.md" />} />
          <Route path="/api" element={<ReferencePage key="api" src="/API.md" />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
