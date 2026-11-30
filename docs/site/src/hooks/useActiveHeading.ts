import { useState, useEffect, useRef, useCallback } from 'react'
import type { HeadingItem } from './useHeadings'

export function useActiveHeading(headings: HeadingItem[]): [string, (id: string) => void] {
  const [activeId, setActiveId] = useState('')
  // Heading the user clicked; while set, the highlight stays put until the scroll finishes
  const pendingRef = useRef<string | null>(null)
  const settleRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const update = useCallback(() => {
    // Query the DOM directly — avoids any mismatch between computed IDs and actual DOM ids
    const main = document.querySelector('main')
    if (!main) return
    const els = main.querySelectorAll<HTMLElement>('h1[id],h2[id],h3[id],h4[id]')
    if (els.length === 0) return

    // Headings near the page end can't scroll up to the 350px line, so over the last stretch of
    // scrolling the line slides down to the viewport bottom; each late heading still gets its turn
    const remaining = document.documentElement.scrollHeight - (window.scrollY + window.innerHeight)
    const line = Math.max(350, window.innerHeight - remaining)

    let current = els[0].id
    els.forEach(el => {
      if (el.getBoundingClientRect().top <= line) {
        current = el.id
      }
    })
    setActiveId(prev => (prev === current ? prev : current))
  }, [])

  const settle = useCallback(() => {
    clearTimeout(settleRef.current)
    const id = pendingRef.current
    pendingRef.current = null
    if (!id) return
    // Highlight the clicked heading if we landed on it (it may not reach the top near the page end);
    // if the user scrolled elsewhere mid-flight, fall back to normal tracking
    const el = document.getElementById(id)
    if (el && el.getBoundingClientRect().top < window.innerHeight) setActiveId(id)
    else update()
  }, [update])

  const armSettle = useCallback(() => {
    clearTimeout(settleRef.current)
    settleRef.current = setTimeout(settle, 150)
  }, [settle])

  const navigate = useCallback((id: string) => {
    pendingRef.current = id
    armSettle()
  }, [armSettle])

  useEffect(() => {
    if (headings.length === 0) return

    const onScroll = () => {
      if (pendingRef.current) armSettle()
      else update()
    }
    const onScrollEnd = () => {
      if (pendingRef.current) settle()
    }

    // Delay slightly so the DOM is painted before we measure
    const t = setTimeout(() => {
      if (!pendingRef.current) update()
    }, 50)
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('scrollend', onScrollEnd)
    return () => {
      clearTimeout(t)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('scrollend', onScrollEnd)
    }
  }, [headings, update, settle, armSettle])

  return [activeId, navigate]
}
