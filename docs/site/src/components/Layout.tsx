import { Outlet } from 'react-router-dom'
import Navbar from './Navbar'
import PageNavProvider from './PageNav'

export default function Layout() {
  return (
    <PageNavProvider>
      <div className="min-h-screen" style={{ background: 'var(--bg)' }}>
        <Navbar />
        <Outlet />
      </div>
    </PageNavProvider>
  )
}
