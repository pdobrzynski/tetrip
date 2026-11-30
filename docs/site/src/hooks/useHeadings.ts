import { useMemo } from 'react'
import GithubSlugger from 'github-slugger'

export interface HeadingItem {
  id: string
  text: string
  level: number
}

export function useHeadings(content: string): HeadingItem[] {
  return useMemo(() => {
    const slugger = new GithubSlugger()
    const result: HeadingItem[] = []
    let inFence = false
    for (const line of content.split('\n')) {
      // Skip "# comment" lines inside code blocks
      if (line.trimStart().startsWith('```')) inFence = !inFence
      if (inFence) continue
      const m = line.match(/^(#{1,4})\s+(.+)$/)
      if (m) {
        result.push({ id: slugger.slug(m[2]), text: m[2], level: m[1].length })
      }
    }
    return result
  }, [content])
}
